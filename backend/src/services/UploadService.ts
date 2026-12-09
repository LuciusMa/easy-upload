import pLimit from 'p-limit';
import fs from 'node:fs/promises';
import type { IRepository } from '../domain/IRepository.js';
import type { IImageProcessor } from '../domain/IImageProcessor.js';
import type {
  ConflictStrategy,
  GitHubSettings,
  NamingStrategy,
  R2Settings,
} from '../domain/entities.js';
import { randomUuid } from '../infrastructure/crypto/encryption.js';
import type { ProviderService } from './ProviderService.js';
import type { ProgressTracker } from './ProgressTracker.js';
import type { AppConfig } from '../config/index.js';
import type { Logger } from '../shared/logger.js';
import { NotFoundError, UploadError, ErrorCode } from '../shared/errors.js';
import { UploadFileProcessor } from './UploadFileProcessor.js';

export interface IncomingFile {
  /** 临时文件绝对路径 */
  tempPath: string;
  /** 客户端提交的相对路径（文件夹上传时保留目录结构） */
  relativePath: string;
  originalName: string;
  contentType: string;
  size: number;
}

export interface UploadStartResult {
  batchId: string;
  totalFiles: number;
}

const DEFAULT_CONCURRENCY = 3;
/** GitHub 每次上传都要提交分支，降低并发可显著减少限流与网络抖动 */
const DEFAULT_GITHUB_CONCURRENCY = 2;

/**
 * 批量上传服务。
 * 负责任务创建、并发调度与批次级进度；单文件流水线见 UploadFileProcessor。
 */
export class UploadService {
  private readonly fileProcessor: UploadFileProcessor;

  constructor(
    private readonly repo: IRepository,
    processor: IImageProcessor,
    private readonly providerService: ProviderService,
    private readonly tracker: ProgressTracker,
    private readonly config: AppConfig,
    private readonly logger: Logger,
  ) {
    this.fileProcessor = new UploadFileProcessor(repo, processor, tracker, config, logger);
  }

  /**
   * 创建上传任务并异步执行。立即返回 batchId 供 WebSocket 订阅。
   */
  async startBatch(providerConfigId: number, files: IncomingFile[]): Promise<UploadStartResult> {
    if (files.length === 0) {
      throw new UploadError(ErrorCode.VALIDATION_ERROR, '没有可上传的文件');
    }
    const record = await this.providerService.getRecord(providerConfigId);
    if (!record) throw new NotFoundError('图床配置', providerConfigId);

    const batchId = randomUuid();
    const task = await this.repo.uploadTask.create({
      provider_config_id: providerConfigId,
      batch_id: batchId,
      total_files: files.length,
    });

    const fileRecords = new Map<number, IncomingFile>();
    for (const f of files) {
      const fr = await this.repo.uploadTask.addFile({
        task_id: task.id,
        local_path: f.tempPath,
        relative_path: f.relativePath,
        original_name: f.originalName,
      });
      fileRecords.set(fr.id, f);
    }

    // 异步执行，不阻塞响应
    void this.runBatch(task.id, batchId, providerConfigId, fileRecords).catch((e) => {
      this.logger.error('批量上传任务异常', { batchId, error: (e as Error).message });
    });

    return { batchId, totalFiles: files.length };
  }

  private async runBatch(
    taskId: number,
    batchId: string,
    providerConfigId: number,
    fileRecords: Map<number, IncomingFile>,
  ): Promise<void> {
    await this.repo.uploadTask.updateStatus(taskId, 'running');
    const record = await this.repo.provider.findById(providerConfigId);
    if (!record) {
      await this.repo.uploadTask.updateStatus(taskId, 'failed', '图床配置不存在');
      return;
    }
    const provider = this.providerService.instantiate(record);
    const settings = JSON.parse(record.settings_json) as GitHubSettings | R2Settings;
    const namingStrategy: NamingStrategy = settings.namingStrategy ?? 'keep';
    const conflictStrategy: ConflictStrategy = settings.conflictStrategy ?? 'rename';

    const concurrency =
      record.provider_type === 'github'
        ? (this.config.upload.githubConcurrency ?? DEFAULT_GITHUB_CONCURRENCY)
        : (this.config.upload.concurrency ?? DEFAULT_CONCURRENCY);
    const limit = pLimit(concurrency);
    const jobs = [...fileRecords.entries()].map(([fileId, file]) =>
      limit(async () => {
        try {
          const result = await this.fileProcessor.process(
            providerConfigId,
            provider,
            settings,
            file,
            namingStrategy,
            conflictStrategy,
            fileId,
            batchId,
          );
          await this.repo.uploadTask.incrementCounters(taskId, 'completed_files');
          // dedup_hit / skipped 已在单文件流水线内部发了事件，这里不再重复发 done
          if (result.status === 'new') {
            this.tracker.emit(batchId, {
              batchId,
              fileId,
              relativePath: file.relativePath,
              status: 'done',
              progress: 100,
              ...(result.imageId !== undefined ? { imageId: result.imageId } : {}),
            });
          }
        } catch (e) {
          const message = (e as Error).message;
          this.logger.warn('文件上传失败', { batchId, file: file.relativePath, error: message });
          await this.repo.uploadTask.updateFile(fileId, { status: 'failed', error_message: message });
          await this.repo.uploadTask.incrementCounters(taskId, 'failed_files');
          this.tracker.emit(batchId, {
            batchId,
            fileId,
            relativePath: file.relativePath,
            status: 'failed',
            progress: 0,
            error: message,
          });
        } finally {
          // 删除临时文件
          await fs.unlink(file.tempPath).catch(() => undefined);
        }
      }),
    );

    await Promise.all(jobs);

    const task = await this.repo.uploadTask.findByBatchId(batchId);
    const finalStatus = task && task.failed_files > 0 ? (task.completed_files > 0 ? 'completed' : 'failed') : 'completed';
    await this.repo.uploadTask.updateStatus(taskId, finalStatus);
    this.tracker.emit(batchId, {
      batchId,
      status: finalStatus,
      totalFiles: task?.total_files ?? fileRecords.size,
      completedFiles: task?.completed_files ?? 0,
      failedFiles: task?.failed_files ?? 0,
    });
  }
}
