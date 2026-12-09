import { randomUUID } from 'node:crypto';
import type { IRepository } from '../domain/IRepository.js';
import type { DeletionResidualRecord, FolderRecord, ImageRecord } from '../domain/entities.js';
import type { DeletionService } from './DeletionService.js';
import { TaskRegistry } from './TaskRegistry.js';
import { QUERY_ALL_LIMIT } from '../domain/limits.js';
import { NotFoundError } from '../shared/errors.js';
import type { Logger } from '../shared/logger.js';

export interface DeleteFolderResult {
  deleted: true;
  deletedFolders: number;
  deletedImages: number;
  deletedFiles: number;
  residuals: DeletionResidualRecord[];
  failedImages: { id: number; name: string; error: string }[];
}

export interface FolderDeletionProgress {
  totalImages: number;
  processedImages: number;
  failedImages: number;
  currentName: string | null;
}

export type FolderDeletionTaskStatus = 'running' | 'completed' | 'failed';

export interface FolderDeletionTaskSnapshot {
  taskId: string;
  folderId: number;
  folderName: string;
  folderPath: string;
  providerConfigId: number;
  status: FolderDeletionTaskStatus;
  totalImages: number;
  processedImages: number;
  failedCount: number;
  deletedFiles: number;
  deletedFolders: number;
  currentName: string | null;
  residuals: DeletionResidualRecord[];
  failedImageDetails: { id: number; name: string; error: string }[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

interface FolderRemovalPlan {
  subtree: FolderRecord[];
  subtreeIds: Set<number>;
  images: ImageRecord[];
}

/**
 * 文件夹删除服务。
 * 支持同步删除与后台异步任务两种入口，逐张复用 DeletionService.remove 的物理删除语义。
 */
export class FolderDeletionService {
  private readonly folderTasks: TaskRegistry<number, FolderDeletionTaskSnapshot>;

  constructor(
    private readonly repo: IRepository,
    private readonly deletions: DeletionService,
    private readonly logger: Logger,
    retentionMs?: number,
  ) {
    this.folderTasks = new TaskRegistry<number, FolderDeletionTaskSnapshot>(
      (task) => task.folderId,
      retentionMs,
    );
  }

  /**
   * 同步删除文件夹（含子文件夹）内的全部图片，再移除已经没有图片的文件夹记录。
   * 单张图片删除失败不中断整体流程，失败图片保留在文件夹中并回报给调用方。
   */
  async removeFolder(id: number): Promise<DeleteFolderResult> {
    const folder = await this.repo.folder.findById(id);
    if (!folder) throw new NotFoundError('文件夹', id);
    const plan = await this.planFolderRemoval(folder);
    return this.runFolderRemoval(folder, plan);
  }

  /**
   * 启动异步删除任务，立即返回任务快照，前端通过 getFolderDeletionTask 轮询进度。
   * 同一文件夹已有运行中的任务时直接复用，避免重复删除。
   */
  async startFolderRemoval(folderId: number): Promise<FolderDeletionTaskSnapshot> {
    const folder = await this.repo.folder.findById(folderId);
    if (!folder) throw new NotFoundError('文件夹', folderId);

    const existing = this.folderTasks.findRunning(folderId);
    if (existing) {
      return { ...existing };
    }

    const plan = await this.planFolderRemoval(folder);
    const task: FolderDeletionTaskSnapshot = {
      taskId: randomUUID(),
      folderId: folder.id,
      folderName: folder.name,
      folderPath: folder.remote_path,
      providerConfigId: folder.provider_config_id,
      status: 'running',
      totalImages: plan.images.length,
      processedImages: 0,
      failedCount: 0,
      deletedFiles: 0,
      deletedFolders: 0,
      currentName: plan.images[0]?.original_name ?? null,
      residuals: [],
      failedImageDetails: [],
      error: null,
      startedAt: new Date().toISOString(),
      finishedAt: null,
    };
    this.folderTasks.add(task);
    void this.runFolderTask(task, folder, plan);
    return { ...task };
  }

  getFolderDeletionTask(taskId: string): FolderDeletionTaskSnapshot {
    const task = this.folderTasks.get(taskId);
    if (!task) throw new NotFoundError('删除任务', taskId);
    return { ...task };
  }

  private async runFolderTask(
    task: FolderDeletionTaskSnapshot,
    folder: FolderRecord,
    plan: FolderRemovalPlan,
  ): Promise<void> {
    try {
      const result = await this.runFolderRemoval(folder, plan, (progress) => {
        task.totalImages = progress.totalImages;
        task.processedImages = progress.processedImages;
        task.failedCount = progress.failedImages;
        task.currentName = progress.currentName;
      });
      task.processedImages = result.deletedImages;
      task.failedCount = result.failedImages.length;
      task.failedImageDetails = result.failedImages;
      task.deletedFiles = result.deletedFiles;
      task.deletedFolders = result.deletedFolders;
      task.residuals = result.residuals;
      task.status = 'completed';
    } catch (e) {
      task.status = 'failed';
      task.error = (e as Error).message;
    } finally {
      task.currentName = null;
      task.finishedAt = new Date().toISOString();
      this.folderTasks.scheduleRemoval(task.taskId);
    }
  }

  private async planFolderRemoval(folder: FolderRecord): Promise<FolderRemovalPlan> {
    const providerConfigId = folder.provider_config_id;
    const subtree = (await this.repo.folder.findByProvider(providerConfigId)).filter(
      (f) =>
        f.remote_path === folder.remote_path ||
        f.remote_path.startsWith(`${folder.remote_path}/`),
    );
    const subtreeIds = new Set(subtree.map((f) => f.id));

    const images = (await this.repo.image.findAll({ providerConfigId, limit: QUERY_ALL_LIMIT })).filter(
      (img) =>
        (img.folder_id !== null && subtreeIds.has(img.folder_id)) ||
        img.folder_path === folder.remote_path ||
        img.folder_path.startsWith(`${folder.remote_path}/`),
    );

    return { subtree, subtreeIds, images };
  }

  private async runFolderRemoval(
    folder: FolderRecord,
    plan: FolderRemovalPlan,
    onProgress?: (progress: FolderDeletionProgress) => void,
  ): Promise<DeleteFolderResult> {
    const providerConfigId = folder.provider_config_id;
    const { subtree, subtreeIds, images } = plan;
    const residuals: DeletionResidualRecord[] = [];
    const failedImages: DeleteFolderResult['failedImages'] = [];
    let deletedImages = 0;
    let failedCount = 0;
    let deletedFiles = 0;

    onProgress?.({
      totalImages: images.length,
      processedImages: 0,
      failedImages: 0,
      currentName: images[0]?.original_name ?? null,
    });

    for (const img of images) {
      onProgress?.({
        totalImages: images.length,
        processedImages: deletedImages,
        failedImages: failedCount,
        currentName: img.original_name,
      });
      try {
        const result = await this.deletions.remove(img.id);
        deletedImages++;
        deletedFiles += result.deletedFiles;
        residuals.push(...result.residuals);
      } catch (e) {
        failedCount++;
        failedImages.push({
          id: img.id,
          name: img.original_name,
          error: (e as Error).message,
        });
      }
    }

    onProgress?.({
      totalImages: images.length,
      processedImages: deletedImages,
      failedImages: failedCount,
      currentName: null,
    });

    // 重新读取，按剩余图片判断哪些文件夹需要保留（失败图片仍占用其文件夹）
    const remainingImages = await this.repo.image.findAll({
      providerConfigId,
      limit: QUERY_ALL_LIMIT,
    });
    const folders = await this.repo.folder.findByProvider(providerConfigId);
    const byId = new Map(folders.map((f) => [f.id, f]));
    const keep = new Set<number>();

    for (const img of remainingImages) {
      if (img.folder_id !== null && subtreeIds.has(img.folder_id)) {
        keep.add(img.folder_id);
        continue;
      }
      if (img.folder_id === null && img.folder_path) {
        const matched = subtree.find((f) => f.remote_path === img.folder_path);
        if (matched) keep.add(matched.id);
      }
    }
    // 子文件夹保留时，祖先文件夹也必须保留，避免级联删除子文件夹记录
    for (const keptId of [...keep]) {
      let parentId = byId.get(keptId)?.parent_id ?? null;
      while (parentId !== null) {
        keep.add(parentId);
        parentId = byId.get(parentId)?.parent_id ?? null;
      }
    }

    const toDelete = subtree
      .filter((f) => !keep.has(f.id))
      .sort((a, b) => b.remote_path.length - a.remote_path.length);
    for (const f of toDelete) {
      await this.repo.folder.delete(f.id);
    }

    if (failedImages.length > 0) {
      this.logger.warn('文件夹删除完成，但部分图片删除失败', {
        folderId: folder.id,
        failedCount: failedImages.length,
      });
    }

    return {
      deleted: true,
      deletedFolders: toDelete.length,
      deletedImages,
      deletedFiles,
      residuals,
      failedImages,
    };
  }
}
