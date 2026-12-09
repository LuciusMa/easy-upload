import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { ServiceContext } from '../context.js';
import { ok } from '../shared/response.js';
import { randomUuid } from '../infrastructure/crypto/encryption.js';
import { SUPPORTED_IMAGE_TYPES } from '../domain/IImageProcessor.js';
import { UploadError, ErrorCode } from '../shared/errors.js';
import type { IncomingFile } from '../services/UploadService.js';

const manifestItemSchema = z.object({ relativePath: z.string().min(1) });

/**
 * 上传路由。
 * multipart 协议：
 *   - 字段 providerConfigId: string
 *   - 字段 manifest: JSON 数组 [{ relativePath }]，与文件到达顺序一致
 *   - 文件字段：任意字段名，按到达顺序对应 manifest
 */
export function registerUploadRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  app.post('/api/uploads', async (request) => {
    const tempDir = ctx.config.upload.tempDir;
    await fsp.mkdir(tempDir, { recursive: true });

    let providerConfigId: number | null = null;
    let manifest: { relativePath: string }[] = [];
    const savedFiles: IncomingFile[] = [];
    const maxBytes = ctx.config.upload.maxFileSizeMB * 1024 * 1024;

    const parts = request.parts({ limits: { fileSize: maxBytes, files: ctx.config.upload.maxFilesPerRequest + 5 } });

    try {
      for await (const part of parts) {
        if (part.type === 'field') {
          if (part.fieldname === 'providerConfigId') {
            providerConfigId = Number(part.value);
          } else if (part.fieldname === 'manifest') {
            manifest = z.array(manifestItemSchema).parse(JSON.parse(String(part.value)));
          }
          continue;
        }

        // 文件部分：落盘到临时目录
        const contentType = part.mimetype;
        if (!SUPPORTED_IMAGE_TYPES.has(contentType)) {
          // 丢弃不支持的类型：消耗流并跳过
          part.file.resume();
          continue;
        }
        const tempPath = path.join(tempDir, `${randomUuid()}`);
        await pipeline(part.file, fs.createWriteStream(tempPath));
        if (part.file.truncated) {
          await fsp.unlink(tempPath).catch(() => undefined);
          throw new UploadError(
            ErrorCode.UPLOAD_FILE_TOO_LARGE,
            `文件超过大小限制 ${ctx.config.upload.maxFileSizeMB}MB`,
          );
        }
        const stat = await fsp.stat(tempPath);
        savedFiles.push({
          tempPath,
          relativePath: part.filename ?? `file-${savedFiles.length}`,
          originalName: part.filename ?? `file-${savedFiles.length}`,
          contentType,
          size: stat.size,
        });
      }
    } catch (e) {
      // 清理已保存的临时文件
      await Promise.all(savedFiles.map((f) => fsp.unlink(f.tempPath).catch(() => undefined)));
      throw e;
    }

    // manifest 按文件到达顺序映射相对路径（客户端需保证顺序一致）
    for (let i = 0; i < savedFiles.length; i++) {
      const m = manifest[i];
      if (m?.relativePath) {
        savedFiles[i]!.relativePath = m.relativePath;
      }
    }

    if (!providerConfigId || !Number.isInteger(providerConfigId)) {
      await Promise.all(savedFiles.map((f) => fsp.unlink(f.tempPath).catch(() => undefined)));
      throw new UploadError(ErrorCode.VALIDATION_ERROR, '缺少有效的 providerConfigId');
    }
    if (savedFiles.length === 0) {
      throw new UploadError(ErrorCode.VALIDATION_ERROR, '没有有效的图片文件');
    }

    const result = await ctx.uploads.startBatch(providerConfigId, savedFiles);
    return ok(result, '上传任务已创建');
  });

  // 查询任务状态（兜底轮询用）
  app.get('/api/uploads/:batchId', async (request) => {
    const { batchId } = z.object({ batchId: z.string().min(1) }).parse(request.params);
    const task = await ctx.repo.uploadTask.findByBatchId(batchId);
    if (!task) {
      return ok(null, '任务不存在');
    }
    const files = await ctx.repo.uploadTask.listFiles(task.id);
    // 秒传文件补充已有图片链接：WebSocket 事件可能早于订阅到达，
    // 前端用该快照补齐状态时也能拿到可复制的链接。
    const filesWithLinks = await Promise.all(
      files.map(async (file) => {
        if (file.status !== 'dedup_hit' || !file.image_id) return file;
        const image = await ctx.repo.image.findById(file.image_id);
        if (!image) return file;
        return {
          ...file,
          dedupOriginalUrl: image.original_url,
          dedupPreviewUrl: image.preview_url,
        };
      }),
    );
    return ok({ task, files: filesWithLinks });
  });
}
