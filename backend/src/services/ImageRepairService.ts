import { randomUUID } from 'node:crypto';
import type { ImageRecord, VariantDetail } from '../domain/entities.js';
import type { IRepository } from '../domain/IRepository.js';
import type { IImageProcessor } from '../domain/IImageProcessor.js';
import { PREVIEW_CONTENT_TYPE } from '../domain/IImageProcessor.js';
import type { IImageProvider } from '../domain/IImageProvider.js';
import type { ProviderService } from './ProviderService.js';
import { TaskRegistry } from './TaskRegistry.js';
import { QUERY_ALL_LIMIT } from '../domain/limits.js';
import { NotFoundError, ValidationError } from '../shared/errors.js';
import { buildDerivedKey } from '../domain/naming.js';
import {
  areVariantsComplete,
  buildBaseDetails,
  hasRepairWork,
  isPreviewComplete,
  planRepairNeeds,
  setVariantDetail,
} from '../domain/repairDetails.js';
import {
  DERIVATIVES_DISABLED_REASON,
  areDerivativesEnabled,
  countGenerated,
  parseVariantDetails,
  serializeVariantDetails,
} from '../domain/variants.js';
import pLimit from 'p-limit';
import type { AppConfig } from '../config/index.js';
import type { Logger } from '../shared/logger.js';

/** 修复前的缺失统计，供前端弹窗展示 */
export interface RepairSummary {
  total: number;
  /** 缺预览（含预览 webp / avif）的图片数 */
  missingPreview: number;
  /** 缺原图 webp / avif 变体的图片数 */
  missingVariants: number;
}

export interface RepairOptions {
  /** 补齐预览图 webp + avif */
  preview: boolean;
  /** 补齐原图 webp / avif 变体 */
  variants: boolean;
  /** 无视已有文件，全部重新生成 */
  force: boolean;
}

export type RepairTaskStatus = 'running' | 'completed' | 'failed';

export interface RepairTaskSnapshot {
  taskId: string;
  providerConfigId: number;
  status: RepairTaskStatus;
  totalImages: number;
  processedImages: number;
  updatedImages: number;
  skippedImages: number;
  failedCount: number;
  currentName: string | null;
  failedImageDetails: { id: number; name: string; error: string }[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

const DEFAULT_REPAIR_CONCURRENCY = 3;

/**
 * 派生文件修复服务。
 * 统计缺失项、后台补齐预览与原图变体，并通过任务快照暴露进度。
 */
export class ImageRepairService {
  private readonly repairTasks: TaskRegistry<number, RepairTaskSnapshot>;

  constructor(
    private readonly repo: IRepository,
    private readonly providerService: ProviderService,
    private readonly processor: IImageProcessor,
    private readonly config: AppConfig,
    private readonly logger: Logger,
  ) {
    this.repairTasks = new TaskRegistry<number, RepairTaskSnapshot>(
      (task) => task.providerConfigId,
      config.task.retentionMs,
    );
  }

  /** 统计当前图床需要修复的图片数量（只读本地索引，不发远程请求） */
  async repairSummary(providerConfigId: number): Promise<RepairSummary> {
    const record = await this.providerService.getRecord(providerConfigId);
    const all = await this.repo.image.findAll({ providerConfigId, limit: QUERY_ALL_LIMIT });
    if (derivativesDisabled(record.settings_json)) {
      return { total: all.length, missingPreview: 0, missingVariants: 0 };
    }

    let missingPreview = 0;
    let missingVariants = 0;
    for (const img of all) {
      const details = parseVariantDetails(img.variant_details);
      if (!isPreviewComplete(img, details)) missingPreview++;
      if (!areVariantsComplete(img, details)) missingVariants++;
    }
    return { total: all.length, missingPreview, missingVariants };
  }

  /**
   * 启动派生文件修复任务，立即返回快照，前端通过 getRepairTask 轮询进度。
   * 同一图床已有运行中的任务时直接复用，避免重复下载与转码。
   */
  async startRepair(
    providerConfigId: number,
    options: RepairOptions,
  ): Promise<RepairTaskSnapshot> {
    const record = await this.providerService.getRecord(providerConfigId);
    if (derivativesDisabled(record.settings_json)) {
      throw new ValidationError(`${DERIVATIVES_DISABLED_REASON}，无法修复`);
    }

    const existing = this.repairTasks.findRunning(providerConfigId);
    if (existing) {
      return { ...existing };
    }

    const all = await this.repo.image.findAll({ providerConfigId, limit: QUERY_ALL_LIMIT });
    const task: RepairTaskSnapshot = {
      taskId: randomUUID(),
      providerConfigId,
      status: 'running',
      totalImages: all.length,
      processedImages: 0,
      updatedImages: 0,
      skippedImages: 0,
      failedCount: 0,
      currentName: all[0]?.original_name ?? null,
      failedImageDetails: [],
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.repairTasks.add(task);
    void this.runRepairTask(task, record.id, all, options);
    return { ...task };
  }

  getRepairTask(taskId: string): RepairTaskSnapshot {
    const task = this.repairTasks.get(taskId);
    if (!task) throw new NotFoundError('修复任务', taskId);
    return { ...task };
  }

  private async runRepairTask(
    task: RepairTaskSnapshot,
    providerConfigId: number,
    all: ImageRecord[],
    options: RepairOptions,
  ): Promise<void> {
    try {
      const provider = this.providerService.instantiate(
        await this.providerService.getRecord(providerConfigId),
      );
      // 列表用于判断远端是否已存在派生文件，避免重复上传；列表不完整也不影响新增。
      const listing = await provider.listObjects();
      const remoteKeys = new Set(listing.objects.map((o) => o.remoteKey));
      const limit = pLimit(this.config.repair.concurrency ?? DEFAULT_REPAIR_CONCURRENCY);

      await Promise.all(
        all.map((img) =>
          limit(async () => {
            task.currentName = img.original_name;
            try {
              const result = await this.repairOne(img, provider, remoteKeys, options);
              if (result === 'updated') task.updatedImages++;
              else task.skippedImages++;
            } catch (e) {
              task.failedCount++;
              task.failedImageDetails.push({
                id: img.id,
                name: img.original_name,
                error: (e as Error).message,
              });
              this.logger.warn('修复派生文件失败', { id: img.id, error: (e as Error).message });
            } finally {
              task.processedImages++;
            }
          }),
        ),
      );

      task.status = 'completed';
      this.logger.info('派生文件修复完成', {
        providerConfigId,
        updated: task.updatedImages,
        skipped: task.skippedImages,
        failed: task.failedCount,
      });
    } catch (e) {
      task.status = 'failed';
      task.error = (e as Error).message;
      this.logger.error('派生文件修复失败', { providerConfigId, error: task.error });
    } finally {
      task.currentName = null;
      task.finishedAt = new Date().toISOString();
      this.repairTasks.scheduleRemoval(task.taskId);
    }
  }

  /** 修复单张图片，返回 'updated' | 'skipped' */
  private async repairOne(
    img: ImageRecord,
    provider: IImageProvider,
    remoteKeys: Set<string>,
    options: RepairOptions,
  ): Promise<'updated' | 'skipped'> {
    // 需要判断必须基于「原始明细」，不能基于补全后的明细：
    // 补全后的明细会把远端不存在的旧派生文件记为 skipped，若据此判断会误判为已完成。
    const details = buildBaseDetails(img, provider, remoteKeys);
    const needs = planRepairNeeds(img, remoteKeys, options);
    if (!hasRepairWork(needs)) return 'skipped';

    const download = createOriginalDownloader(img);
    let changed = false;

    if (needs.previewWebp || needs.previewAvif) {
      changed =
        (await this.repairPreview(
          img,
          provider,
          remoteKeys,
          options,
          needs.previewWebp,
          needs.previewAvif,
          download,
          details,
        )) || changed;
    }

    if (needs.originalWebp || needs.originalAvif) {
      changed =
        (await this.repairOriginalVariants(
          img,
          provider,
          remoteKeys,
          options,
          needs.originalWebp,
          needs.originalAvif,
          download,
          details,
        )) || changed;
    }

    if (!changed) return 'skipped';

    await this.repo.image.update(img.id, {
      variant_details: serializeVariantDetails(details),
      variants_generated: countGenerated(details),
    });
    return 'updated';
  }

  /** 修复预览图（webp 主体 + avif 变体），返回是否产生变更 */
  private async repairPreview(
    img: ImageRecord,
    provider: IImageProvider,
    remoteKeys: Set<string>,
    options: RepairOptions,
    needWebp: boolean,
    needAvif: boolean,
    download: () => Promise<Buffer>,
    details: VariantDetail[],
  ): Promise<boolean> {
    const original = await download();
    const preview = await this.processor.generatePreview(original, {
      maxEdge: this.config.preview.maxEdge,
      quality: this.config.preview.quality,
      skipBelowKB: this.config.preview.skipBelowKB,
    });
    const previewAvifKey = buildDerivedKey(img.remote_key, 'preview', 'avif');

    if (preview.skipped) {
      // 原图足够小：按规则直接复用原图作预览
      const originalUrl = provider.getOriginalURL(img.remote_key);
      await this.repo.image.update(img.id, {
        preview_remote_key: img.remote_key,
        preview_url: originalUrl,
        preview_size: original.byteLength,
      });
      setVariantDetail(details, 'preview', 'webp', {
        key: img.remote_key,
        url: originalUrl,
        status: 'skipped',
        reason: '原图较小，复用原图',
      });
      setVariantDetail(details, 'preview', 'avif', {
        key: img.remote_key,
        url: originalUrl,
        status: 'skipped',
        reason: '原图较小，复用原图',
      });
      return true;
    }

    let changed = false;
    if (needWebp) {
      const previewKey = buildDerivedKey(img.remote_key, 'preview', 'webp');
      if (options.force || !remoteKeys.has(previewKey)) {
        await provider.upload({
          file: preview.buffer,
          remoteKey: previewKey,
          contentType: PREVIEW_CONTENT_TYPE,
        });
      }
      const previewUrl = provider.getPreviewURL(previewKey);
      await this.repo.image.update(img.id, {
        preview_remote_key: previewKey,
        preview_url: previewUrl,
        preview_size: preview.buffer.byteLength,
      });
      setVariantDetail(details, 'preview', 'webp', {
        key: previewKey,
        url: previewUrl,
        status: 'done',
        bytes: preview.buffer.byteLength,
      });
      changed = true;
    }

    if (needAvif) {
      const previewAvif = await this.processor.generatePreviewAvif(preview.buffer);
      if (previewAvif) {
        if (options.force || !remoteKeys.has(previewAvifKey)) {
          await provider.upload({
            file: previewAvif,
            remoteKey: previewAvifKey,
            contentType: 'image/avif',
          });
        }
        setVariantDetail(details, 'preview', 'avif', {
          key: previewAvifKey,
          url: provider.getPreviewURL(previewAvifKey),
          status: 'done',
          bytes: previewAvif.byteLength,
        });
      } else {
        setVariantDetail(details, 'preview', 'avif', {
          key: previewAvifKey,
          status: 'skipped',
          reason: '预览 AVIF 未生成',
        });
      }
      changed = true;
    }

    return changed;
  }

  /** 修复原图级 webp / avif 变体，返回是否产生变更 */
  private async repairOriginalVariants(
    img: ImageRecord,
    provider: IImageProvider,
    remoteKeys: Set<string>,
    options: RepairOptions,
    needWebp: boolean,
    needAvif: boolean,
    download: () => Promise<Buffer>,
    details: VariantDetail[],
  ): Promise<boolean> {
    const original = await download();
    const variants = await this.processor.generateOriginalVariants(
      original,
      img.content_type,
      this.config.preview.quality,
    );

    let changed = false;
    for (const format of ['webp', 'avif'] as const) {
      const needed = format === 'webp' ? needWebp : needAvif;
      if (!needed) continue;
      const key = buildDerivedKey(img.remote_key, 'original', format);
      const variantBuffer = variants[format];
      if (!variantBuffer) {
        const error = variants.errors?.[format];
        setVariantDetail(details, 'original', format, {
          key,
          status: error ? 'failed' : 'skipped',
          reason: error ?? variants.skipped?.[format] ?? '未生成',
        });
        changed = true;
        continue;
      }
      if (options.force || !remoteKeys.has(key)) {
        await provider.upload({
          file: variantBuffer,
          remoteKey: key,
          contentType: `image/${format}`,
        });
      }
      setVariantDetail(details, 'original', format, {
        key,
        url: provider.getOriginalURL(key),
        status: 'done',
        bytes: variantBuffer.byteLength,
      });
      changed = true;
    }
    return changed;
  }
}

/** 从图床 settings_json 判断是否关闭了派生文件 */
function derivativesDisabled(settingsJson: string): boolean {
  try {
    const settings = JSON.parse(settingsJson) as { generateDerivatives?: boolean };
    return !areDerivativesEnabled(settings);
  } catch {
    return false;
  }
}

/** 原图下载器：同一张图在预览与原图变体修复间共享一次下载 */
function createOriginalDownloader(img: ImageRecord): () => Promise<Buffer> {
  let buffer: Buffer | null = null;
  return async () => {
    if (buffer) return buffer;
    if (!img.original_url) throw new Error('图片缺少 original_url，无法下载原图');
    const resp = await fetch(img.original_url);
    if (!resp.ok) throw new Error(`下载原图失败: HTTP ${resp.status}`);
    buffer = Buffer.from(await resp.arrayBuffer());
    return buffer;
  };
}

