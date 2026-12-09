import type { IRepository } from '../domain/IRepository.js';
import type { ListObjectResult } from '../domain/IImageProvider.js';
import { extOf, isDerivedKey, isImageKey, isSourceImageKey, previewKeyCandidates, splitKey, stemOf } from '../domain/naming.js';
import { guessContentType } from '../domain/contentType.js';
import { QUERY_ALL_LIMIT } from '../domain/limits.js';
import type { ProviderService } from './ProviderService.js';
import { ensureFolderChain } from './folderPath.js';
import { AppError, ErrorCode, NotFoundError } from '../shared/errors.js';
import type { Logger } from '../shared/logger.js';
import { sqliteNow } from '../shared/time.js';

export interface SyncResult {
  syncLogId: number;
  status: 'completed' | 'failed';
  added: number;
  updated: number;
  removed: number;
  /** 完成但需要提醒的情况（如列表骤降触发移除保护） */
  warning?: string;
  error?: string;
}

/** 列表骤降保护默认阈值：远程数量低于本地记录的比例，且绝对差额达到该值才触发 */
const DEFAULT_SHRINK_RATIO = 0.5;
const DEFAULT_SHRINK_MIN_DIFF = 10;

export interface SyncServiceOptions {
  shrinkRatio?: number;
  shrinkMinDiff?: number;
}

/**
 * 同步服务：将远程图床文件列表与本地索引对比，新增/更新/移除。
 * 同一图床同一时间只允许一个同步任务。
 */
export class SyncService {
  private running = new Set<number>();

  constructor(
    private readonly repo: IRepository,
    private readonly providerService: ProviderService,
    private readonly logger: Logger,
    private readonly options: SyncServiceOptions = {},
  ) {}

  async sync(providerConfigId: number): Promise<SyncResult> {
    if (this.running.has(providerConfigId)) {
      throw new AppError(ErrorCode.SYNC_IN_PROGRESS, '该图床正在同步中，请稍后再试', 409);
    }
    const record = await this.repo.provider.findById(providerConfigId);
    if (!record) throw new NotFoundError('图床配置', providerConfigId);

    this.running.add(providerConfigId);
    const log = await this.repo.syncLog.create({
      provider_config_id: providerConfigId,
      provider_type: record.provider_type,
      sync_type: 'manual',
    });

    let added = 0;
    let updated = 0;
    let removed = 0;
    try {
      const provider = this.providerService.instantiate(record);
      const listing = await provider.listObjects();
      const remoteObjects = listing.objects;

      // 待清理的删除残留不能被同步重新导入成新图片
      const pendingResiduals = await this.repo.deletionResidual.findAll({
        providerConfigId,
        status: 'pending',
        limit: QUERY_ALL_LIMIT,
      });
      const residualKeys = new Set(pendingResiduals.map((r) => r.remote_key));

      // 过滤派生目录（_derived / _previews）、目录占位与非图片
      const candidates = remoteObjects.filter(
        (o) =>
          !isDerivedKey(o.remoteKey) &&
          !o.remoteKey.endsWith('/') &&
          isImageKey(o.remoteKey),
      );
      const imageObjects = this.filterGeneratedVariants(candidates).filter(
        (o) => !residualKeys.has(o.remoteKey),
      );
      const remoteKeySet = new Set(imageObjects.map((o) => o.remoteKey));
      // 派生文件匹配需要全量 key（含 _derived / _previews）
      const allRemoteKeys = new Set(remoteObjects.map((o) => o.remoteKey));

      // 本地现有记录
      const allLocalImages = await this.repo.image.findAll({
        providerConfigId,
        limit: QUERY_ALL_LIMIT,
      });
      const localByKey = new Map(allLocalImages.map((img) => [img.remote_key, img]));

      const now = sqliteNow();

      // 新增或更新
      for (const obj of imageObjects) {
        const local = localByKey.get(obj.remoteKey);
        if (local) {
          // 已存在：大小变化或链接失效时更新；链接始终按当前图床配置重算并比对
          const expectedOriginalUrl = provider.getOriginalURL(obj.remoteKey);
          let previewKey = local.preview_remote_key;
          // 预览 key 在远程已不存在时重新匹配，避免继续指向失效文件
          if (previewKey && previewKey !== local.remote_key && !allRemoteKeys.has(previewKey)) {
            previewKey = this.matchPreviewKey(obj.remoteKey, allRemoteKeys);
          }
          if (!previewKey) {
            previewKey = this.matchPreviewKey(obj.remoteKey, allRemoteKeys);
          }
          const expectedPreviewUrl = previewKey
            ? previewKey === obj.remoteKey
              ? provider.getOriginalURL(previewKey)
              : provider.getPreviewURL(previewKey)
            : expectedOriginalUrl;

          const needUpdate =
            local.original_size !== obj.size ||
            local.original_url !== expectedOriginalUrl ||
            local.preview_remote_key !== previewKey ||
            (local.preview_url ?? null) !== expectedPreviewUrl;

          if (needUpdate) {
            await this.repo.image.update(local.id, {
              original_size: obj.size,
              last_synced_at: now,
              original_url: expectedOriginalUrl,
              preview_remote_key: previewKey,
              preview_url: expectedPreviewUrl,
            });
            updated++;
          } else {
            await this.repo.image.update(local.id, { last_synced_at: now });
          }
        } else {
          // 全新 INSERT
          const folderPath = obj.remoteKey.includes('/')
            ? obj.remoteKey.slice(0, obj.remoteKey.lastIndexOf('/'))
            : '';
          const name = obj.remoteKey.slice(obj.remoteKey.lastIndexOf('/') + 1);
          const folderId = await ensureFolderChain(this.repo, providerConfigId, folderPath);
          // 预览图：尝试匹配 _derived 下同名的 webp
          const previewKey = this.matchPreviewKey(obj.remoteKey, allRemoteKeys);
          await this.repo.image.create({
            provider_config_id: providerConfigId,
            folder_id: folderId,
            original_name: name,
            remote_key: obj.remoteKey,
            preview_remote_key: previewKey,
            original_url: provider.getOriginalURL(obj.remoteKey),
            preview_url: previewKey ? provider.getPreviewURL(previewKey) : provider.getOriginalURL(obj.remoteKey),
            original_size: obj.size,
            preview_size: null,
            content_type: guessContentType(name),
            width: null,
            height: null,
            folder_path: folderPath,
            content_hash: null,
            tags: null,
            uploaded_at: now,
            last_synced_at: now,
            variants_generated: 0,
          });
          if (folderId !== null) {
            await this.repo.folder.updateImageCount(folderId, 1);
          }
          added++;
        }
      }

      // 本地存在、远程无 → 直接移除本地索引（删除不可恢复）。
      // 列表不完整或数量骤降时跳过移除，避免把误判当成用户删除。
      const localCount = allLocalImages.length;
      const remoteCount = remoteKeySet.size;
      const shrinkSuspected =
        localCount > 0 &&
        remoteCount < localCount * (this.options.shrinkRatio ?? DEFAULT_SHRINK_RATIO) &&
        localCount - remoteCount >= (this.options.shrinkMinDiff ?? DEFAULT_SHRINK_MIN_DIFF);
      const skipRemoval = listing.incomplete === true || shrinkSuspected;
      let warning: string | undefined;

      if (skipRemoval) {
        warning =
          listing.incomplete === true
            ? '远程返回的文件列表不完整（可能超过图床单次列表上限），本次已跳过移除本地记录。请缩小同步范围或稍后重试。'
            : `远程图片数量（${remoteCount}）明显少于本地记录（${localCount}），已跳过移除本地记录。请确认图床内容；若确认是批量清空，需要在图库中手动删除对应图片记录。`;
        this.logger.warn('同步跳过移除本地记录', {
          providerConfigId,
          localCount,
          remoteCount,
          incomplete: listing.incomplete === true,
        });
      } else {
        for (const img of allLocalImages) {
          if (!remoteKeySet.has(img.remote_key)) {
            await this.repo.image.purge(img.id);
            if (img.folder_id !== null) {
              await this.repo.folder.updateImageCount(img.folder_id, -1);
            }
            removed++;
          }
        }
      }

      await this.repo.syncLog.finish(log.id, {
        status: 'completed',
        warning_message: warning ?? null,
        objects_added: added,
        objects_updated: updated,
        objects_removed: removed,
      });
      this.logger.info('同步完成', { providerConfigId, added, updated, removed, warning });
      return { syncLogId: log.id, status: 'completed', added, updated, removed, warning };
    } catch (e) {
      const message = (e as Error).message;
      await this.repo.syncLog.finish(log.id, {
        status: 'failed',
        error_message: message,
        objects_added: added,
        objects_updated: updated,
        objects_removed: removed,
      });
      this.logger.error('同步失败', { providerConfigId, error: message });
      return { syncLogId: log.id, status: 'failed', added, updated, removed, error: message };
    } finally {
      this.running.delete(providerConfigId);
    }
  }

  async recentLogs(providerConfigId: number, limit = 20) {
    return this.repo.syncLog.findRecent(providerConfigId, limit);
  }

  /**
   * 生成的原图变体与原图同目录、同 stem、仅扩展名不同。
   * 同一组里优先保留非 WebP/AVIF 的原图；只有 WebP/AVIF 时优先保留 WebP。
   * 避免同步把 photo.webp / photo.avif 当作独立图片入库。
   */
  private filterGeneratedVariants(objects: ListObjectResult[]): ListObjectResult[] {
    const groups = new Map<
      string,
      { nonVariant: string[]; webp?: string; avif?: string }
    >();
    for (const obj of objects) {
      const key = obj.remoteKey;
      const { dir, name } = splitKey(key);
      const ext = extOf(name);
      if (!ext) continue;
      const id = `${dir}/${stemOf(name)}`;

      let group = groups.get(id);
      if (!group) {
        group = { nonVariant: [] };
        groups.set(id, group);
      }
      if (ext === 'webp') {
        group.webp = key;
      } else if (ext === 'avif') {
        group.avif = key;
      } else if (isSourceImageKey(key)) {
        group.nonVariant.push(key);
      }
    }

    const keep = new Set<string>();
    for (const group of groups.values()) {
      if (group.nonVariant.length > 0) {
        group.nonVariant.forEach((key) => keep.add(key));
      } else if (group.webp) {
        keep.add(group.webp);
      } else if (group.avif) {
        keep.add(group.avif);
      }
    }

    return objects.filter((obj) => keep.has(obj.remoteKey));
  }

  /** 在远程 key 集合中寻找同目录派生目录下的预览图（新 _derived 优先，兼容历史 _previews） */
  private matchPreviewKey(originalKey: string, allKeys: Set<string>): string | null {
    return previewKeyCandidates(originalKey).find((key) => allKeys.has(key)) ?? null;
  }
}
