import fs from 'node:fs/promises';
import type { IRepository } from '../domain/IRepository.js';
import type {
  IImageProcessor,
  ImageMetadata,
  PreviewResult,
  VariantsResult,
} from '../domain/IImageProcessor.js';
import type { BatchUploadResult, UploadParams } from '../domain/IImageProvider.js';
import type {
  ConflictStrategy,
  GitHubSettings,
  ImageRecord,
  NamingStrategy,
  R2Settings,
} from '../domain/entities.js';
import {
  buildRemoteKey,
  resolveConflict,
  sanitizeRelativePath,
} from '../domain/naming.js';
import { buildUploadPlan, type UploadPlan } from '../domain/uploadPlan.js';
import {
  areDerivativesEnabled,
  countGenerated,
  serializeVariantDetails,
} from '../domain/variants.js';
import { contentHash } from '../infrastructure/crypto/encryption.js';
import type { ProviderService } from './ProviderService.js';
import type { ProgressTracker } from './ProgressTracker.js';
import type { AppConfig } from '../config/index.js';
import type { Logger } from '../shared/logger.js';
import { sqliteNow } from '../shared/time.js';
import { ensureFolderChain } from './folderPath.js';
import type { IncomingFile } from './UploadService.js';

type UploadProvider = ReturnType<ProviderService['instantiate']>;

type ProcessResult = {
  imageId?: number;
  status: 'new' | 'dedup_hit' | 'skipped' | 'conflict_skip';
};

interface PreparedDerivatives {
  preview: PreviewResult;
  meta: ImageMetadata;
  originalVariants: VariantsResult;
  previewAvif: Buffer | undefined;
}

interface PersistImageInput {
  providerConfigId: number;
  provider: UploadProvider;
  finalKey: string;
  file: IncomingFile;
  buffer: Buffer;
  hash: string;
  meta: ImageMetadata;
  plan: UploadPlan;
}

interface UploadPlanExecutionInput extends PersistImageInput {
  fileId: number;
  batchId: string;
}

/**
 * 批量上传：支持 uploadMany 的图床（GitHub）一次提交多个对象；
 * 其他图床退化为逐个上传，保持原有的单对象失败处理语义。
 */
async function uploadAll(
  provider: UploadProvider,
  params: UploadParams[],
): Promise<BatchUploadResult[]> {
  if (provider.uploadMany) {
    return provider.uploadMany(params);
  }
  const results: BatchUploadResult[] = [];
  for (const item of params) {
    try {
      results.push({ remoteKey: item.remoteKey, ok: true, result: await provider.upload(item) });
    } catch (e) {
      results.push({ remoteKey: item.remoteKey, ok: false, error: (e as Error).message });
    }
  }
  return results;
}

/**
 * 单文件上传流水线：读文件 → SHA-256 去重（命中秒传）→ sanitize → namingStrategy →
 * conflictStrategy → 压缩预览图 → 上传原图 + 预览图 → 落库 → 进度推送。
 */
export class UploadFileProcessor {
  constructor(
    private readonly repo: IRepository,
    private readonly processor: IImageProcessor,
    private readonly tracker: ProgressTracker,
    private readonly config: AppConfig,
    private readonly logger: Logger,
  ) {}

  /**
   * 处理单个文件。
   * @returns 落库后的 imageId；skip 策略跳过时返回 undefined
   */
  async process(
    providerConfigId: number,
    provider: UploadProvider,
    settings: GitHubSettings | R2Settings,
    file: IncomingFile,
    namingStrategy: NamingStrategy,
    conflictStrategy: ConflictStrategy,
    fileId: number,
    batchId: string,
  ): Promise<ProcessResult> {
    const buffer = await fs.readFile(file.tempPath);
    const hash = contentHash(buffer);

    // 1. SHA-256 去重：命中直接复用已有记录（秒传）
    const dedup = await this.dedupHit(providerConfigId, file, fileId, batchId, hash);
    if (dedup) return dedup;

    // 2. sanitize + namingStrategy → remoteKey
    const cleanPath = sanitizeRelativePath(file.relativePath);
    const baseKey = buildRemoteKey({
      relativePath: cleanPath,
      namingStrategy,
      contentHash: hash,
      ...(settings.remoteDir ? { remoteDir: settings.remoteDir } : {}),
    });

    // 3. conflictStrategy（以本地索引判断冲突）
    const resolved = await this.resolveFinalKey(
      providerConfigId,
      file,
      fileId,
      batchId,
      baseKey,
      conflictStrategy,
    );
    if ('skipped' in resolved) return resolved.skipped;
    const finalKey = resolved.finalKey;

    // 4. 派生文件开关：关闭时只读元数据；开启时压缩预览图并生成全部变体
    const generateDerivatives = areDerivativesEnabled(settings);
    await this.repo.uploadTask.updateFile(fileId, { status: 'compressing', progress: 20 });
    this.emitProgress(batchId, fileId, file.relativePath, 'compressing', 20);

    let prepared: PreparedDerivatives | undefined;
    let meta: ImageMetadata;
    if (generateDerivatives) {
      prepared = await this.prepareDerivatives(buffer, file.contentType);
      meta = prepared.meta;
      this.logger.info('变体生成结果', {
        batchId,
        finalKey,
        webp: prepared.originalVariants.webp
          ? `${Math.round(prepared.originalVariants.webp.length / 1024)}KB`
          : 'skip',
        avif: prepared.originalVariants.avif
          ? `${Math.round(prepared.originalVariants.avif.length / 1024)}KB`
          : 'skip',
        previewSkipped: prepared.preview.skipped,
      });
    } else {
      meta = await this.processor.getMetadata(buffer);
      this.logger.info('已关闭派生文件，仅上传原图', { batchId, finalKey });
    }

    // 5. 组装上传对象并执行（GitHub 会合并成一次提交）
    const plan = buildUploadPlan({
      provider,
      finalKey,
      buffer,
      contentType: file.contentType,
      derivatives: generateDerivatives,
      // 关闭派生文件时以下字段不会被使用，仅用于满足计划函数的输入类型
      preview: prepared?.preview ?? {
        buffer,
        width: meta.width,
        height: meta.height,
        skipped: true,
      },
      previewAvif: prepared?.previewAvif,
      originalVariants: prepared?.originalVariants ?? {},
    });
    const image = await this.executeUploadPlan({
      providerConfigId,
      provider,
      file,
      fileId,
      batchId,
      finalKey,
      buffer,
      hash,
      meta,
      plan,
    });
    return { imageId: image.id, status: 'new' };
  }

  /** 命中内容哈希时直接复用已有记录（秒传），未命中返回 null */
  private async dedupHit(
    providerConfigId: number,
    file: IncomingFile,
    fileId: number,
    batchId: string,
    hash: string,
  ): Promise<{ imageId: number; status: 'dedup_hit' } | null> {
    const existing = await this.repo.image.findByContentHash(providerConfigId, hash);
    if (!existing) return null;

    await this.repo.uploadTask.updateFile(fileId, {
      status: 'dedup_hit',
      progress: 100,
      image_id: existing.id,
    });
    this.tracker.emit(batchId, {
      batchId,
      fileId,
      relativePath: file.relativePath,
      status: 'dedup_hit',
      progress: 100,
      dedupHit: true,
      imageId: existing.id,
      dedupOriginalUrl: existing.original_url,
      dedupPreviewUrl: existing.preview_url,
    });
    this.logger.info('秒传命中', { batchId, file: file.relativePath, hash });
    return { imageId: existing.id, status: 'dedup_hit' };
  }

  /** 依据冲突策略计算最终 key；skip 策略冲突时返回跳过结果 */
  private async resolveFinalKey(
    providerConfigId: number,
    file: IncomingFile,
    fileId: number,
    batchId: string,
    baseKey: string,
    strategy: ConflictStrategy,
  ): Promise<{ finalKey: string } | { skipped: { status: 'conflict_skip' } }> {
    const conflicts =
      (await this.repo.image.findByRemoteKey(providerConfigId, baseKey)) !== null;
    if (!conflicts) return { finalKey: baseKey };

    if (strategy === 'skip') {
      await this.repo.uploadTask.updateFile(fileId, { status: 'skipped', progress: 100 });
      this.tracker.emit(batchId, {
        batchId,
        fileId,
        relativePath: file.relativePath,
        status: 'skipped',
        progress: 100,
      });
      return { skipped: { status: 'conflict_skip' } };
    }

    if (strategy === 'rename') {
      const renamed = await resolveConflict(
        baseKey,
        async (candidate) =>
          (await this.repo.image.findByRemoteKey(providerConfigId, candidate)) !== null,
        'rename',
      );
      return { finalKey: renamed ?? baseKey };
    }

    // overwrite: 保持 baseKey，上传覆盖后更新已有记录
    return { finalKey: baseKey };
  }

  /** 执行上传计划（原图 + 变体 + 预览图）并落库 */
  private async executeUploadPlan(input: UploadPlanExecutionInput): Promise<ImageRecord> {
    const { providerConfigId, provider, file, fileId, batchId, finalKey, buffer, hash, meta, plan } =
      input;

    await this.repo.uploadTask.updateFile(fileId, { status: 'uploading', progress: 35 });
    this.emitProgress(batchId, fileId, file.relativePath, 'uploading', 35);
    const results = await uploadAll(
      provider,
      plan.pending.map((item) => item.params),
    );
    const resultByKey = new Map(results.map((item) => [item.remoteKey, item]));
    for (const item of plan.pending) {
      const result = resultByKey.get(item.params.remoteKey);
      if (result?.ok) continue;

      const reason = result?.error ?? '上传失败';
      if (item.detail) {
        item.detail.status = 'failed';
        item.detail.reason = reason;
        delete item.detail.url;
        this.logger.warn('变体上传失败', { remoteKey: item.params.remoteKey, error: reason });
      }
      // 原图/预览失败则整张图片失败；单个格式变体失败只记录明细，不阻断主流程
      if (item.required) {
        throw new Error(`${item.params.remoteKey}: ${reason}`);
      }
    }

    // overwrite 时更新已有记录，写入变种明细与真实生成数量
    const image = await this.persistImage({
      providerConfigId,
      provider,
      finalKey,
      file,
      buffer,
      hash,
      meta,
      plan,
    });

    await this.repo.uploadTask.updateFile(fileId, {
      status: 'done',
      progress: 100,
      image_id: image.id,
    });
    return image;
  }

  /** 生成预览图、元数据与全部格式变体 */
  private async prepareDerivatives(
    buffer: Buffer,
    contentType: string,
  ): Promise<PreparedDerivatives> {
    const preview = await this.processor.generatePreview(buffer, {
      maxEdge: this.config.preview.maxEdge,
      quality: this.config.preview.quality,
      skipBelowKB: this.config.preview.skipBelowKB,
    });
    const meta = await this.processor.getMetadata(buffer);
    const originalVariants = await this.processor.generateOriginalVariants(
      buffer,
      contentType,
      this.config.preview.quality,
    );
    const previewAvif = preview.skipped
      ? undefined
      : await this.processor.generatePreviewAvif(preview.buffer);
    return { preview, meta, originalVariants, previewAvif };
  }

  /** 写入或更新图片记录，并维护所在文件夹的图片计数 */
  private async persistImage(input: PersistImageInput): Promise<ImageRecord> {
    const { providerConfigId, provider, finalKey, file, buffer, hash, meta, plan } = input;
    const folderPath = finalKey.includes('/') ? finalKey.slice(0, finalKey.lastIndexOf('/')) : '';
    const now = sqliteNow();
    const details = plan.details;

    const old = await this.repo.image.findByRemoteKey(providerConfigId, finalKey);
    if (old) {
      await this.repo.image.update(old.id, {
        original_name: file.originalName,
        preview_remote_key: plan.previewRemoteKey,
        preview_url: plan.previewUrl,
        original_size: buffer.byteLength,
        preview_size: plan.previewSize,
        content_type: file.contentType,
        width: meta.width,
        height: meta.height,
        content_hash: hash,
        uploaded_at: now,
        variants_generated: countGenerated(details),
        variant_details: serializeVariantDetails(details),
      });
      return (await this.repo.image.findById(old.id))!;
    }

    const folderId = await ensureFolderChain(this.repo, providerConfigId, folderPath);
    const image = await this.repo.image.create({
      provider_config_id: providerConfigId,
      folder_id: folderId,
      original_name: file.originalName,
      remote_key: finalKey,
      preview_remote_key: plan.previewRemoteKey,
      original_url: provider.getOriginalURL(finalKey),
      preview_url: plan.previewUrl,
      original_size: buffer.byteLength,
      preview_size: plan.previewSize,
      content_type: file.contentType,
      width: meta.width,
      height: meta.height,
      folder_path: folderPath,
      content_hash: hash,
      tags: null,
      uploaded_at: now,
      last_synced_at: null,
      variants_generated: countGenerated(details),
      variant_details: serializeVariantDetails(details),
    });
    if (folderId !== null) {
      await this.repo.folder.updateImageCount(folderId, 1);
    }
    return image;
  }

  private emitProgress(
    batchId: string,
    fileId: number,
    relativePath: string,
    status: string,
    progress: number,
  ): void {
    this.tracker.emit(batchId, { batchId, fileId, relativePath, status, progress });
  }
}
