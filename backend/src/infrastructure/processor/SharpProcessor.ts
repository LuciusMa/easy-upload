import sharp from 'sharp';
import type {
  IImageProcessor,
  ImageMetadata,
  PreviewResult,
  VariantsResult,
} from '../../domain/IImageProcessor.js';
import { AppError, ErrorCode } from '../../shared/errors.js';
import type { Logger } from '../../shared/logger.js';

/** 从文件扩展名或 MIME 到 sharp format 名（统一小写） */
function mimeToFormat(mime: string | undefined): string {
  if (!mime) return 'unknown';
  return mime.replace('image/', '').toLowerCase();
}

export interface SharpProcessorOptions {
  /** AVIF 变体质量（默认 55） */
  avifQuality?: number;
  /** SVG 栅格化后的最长边（默认 2000px） */
  svgRasterMaxEdge?: number;
  logger?: Logger;
}

/**
 * sharp 图片处理器。
 */
export class SharpProcessor implements IImageProcessor {
  constructor(private readonly options: SharpProcessorOptions = {}) {}

  async getMetadata(file: Buffer): Promise<ImageMetadata> {
    try {
      const meta = await sharp(file).metadata();
      if (!meta.width || !meta.height) {
        throw new Error('无法读取图片尺寸');
      }
      return {
        width: meta.width,
        height: meta.height,
        format: meta.format ?? 'unknown',
        hasAlpha: meta.hasAlpha ?? false,
      };
    } catch (e) {
      throw new AppError(
        ErrorCode.UPLOAD_PROCESS_FAILED,
        `图片解析失败: ${(e as Error).message}`,
        400,
      );
    }
  }

  async generatePreview(
    file: Buffer,
    opts: { maxEdge: number; quality: number; skipBelowKB: number },
  ): Promise<PreviewResult> {
    const meta = await this.getMetadata(file);

    // 早停：原图足够小且已是 web 友好格式，直接使用原图
    const isWebFriendly = ['jpeg', 'png', 'webp', 'gif', 'avif'].includes(meta.format);
    if (file.byteLength <= opts.skipBelowKB * 1024 && isWebFriendly) {
      return { buffer: file, width: meta.width, height: meta.height, skipped: true };
    }

    // SVG 等矢量图：先栅格化
    const needsResize = Math.max(meta.width, meta.height) > opts.maxEdge;

    try {
      let pipeline = sharp(file, { animated: meta.format === 'gif' }).rotate(); // rotate() 无参 = 按 EXIF 修正
      if (needsResize) {
        pipeline = pipeline.resize({
          width: opts.maxEdge,
          height: opts.maxEdge,
          fit: 'inside',
          withoutEnlargement: true,
        });
      }
      const buffer = await pipeline
        .webp({ quality: opts.quality, alphaQuality: opts.quality })
        .toBuffer();

      const outMeta = await sharp(buffer).metadata();
      return {
        buffer,
        width: outMeta.width ?? meta.width,
        height: outMeta.height ?? meta.height,
        skipped: false,
      };
    } catch (e) {
      throw new AppError(
        ErrorCode.UPLOAD_PROCESS_FAILED,
        `预览图生成失败: ${(e as Error).message}`,
        400,
      );
    }
  }

  /**
   * 生成原图级 webp + avif 变体（不 resize，保持原始分辨率）。
   * 智能跳过：原图已是 webp → 跳过 webp 变体；已是 avif → 跳过 avif 变体。
   */
  async generateOriginalVariants(
    file: Buffer,
    originalMime?: string,
    quality: number = 85,
  ): Promise<VariantsResult> {
    const fmt = mimeToFormat(originalMime);
    const result: VariantsResult = {};

    // SVG/HEIC 先栅格化到合理尺寸
    let basePipeline = sharp(file, { animated: fmt === 'gif' || fmt === 'webp' }).rotate();
    const rasterMaxEdge = this.options.svgRasterMaxEdge ?? 2000;
    if (fmt === 'svg') {
      basePipeline = basePipeline.resize({ width: rasterMaxEdge, height: rasterMaxEdge, fit: 'inside' });
    }

    // webp 变体（原图已是 webp 跳过）
    if (fmt !== 'webp' && fmt !== 'avif') {
      try {
        result.webp = await basePipeline.clone().webp({ quality, alphaQuality: quality }).toBuffer();
      } catch (e) {
        // 单格式失败不阻断流程
        this.options.logger?.warn('[SharpProcessor] webp 变体生成失败', {
          error: (e as Error).message,
        });
        result.errors = { ...result.errors, webp: (e as Error).message };
      }
    } else {
      result.skipped = {
        ...result.skipped,
        webp: fmt === 'webp' ? '原图已是 WebP' : '原图已是 AVIF',
      };
    }

    // avif 变体（原图已是 avif 跳过；gif 也跳过，sharp avif 不支持动画）
    if (fmt !== 'avif' && fmt !== 'gif') {
      try {
        result.avif = await basePipeline.clone().avif({ quality: this.options.avifQuality ?? 55 }).toBuffer();
      } catch (e) {
        // 单格式失败不阻断流程
        this.options.logger?.warn('[SharpProcessor] avif 变体生成失败', {
          error: (e as Error).message,
        });
        result.errors = { ...result.errors, avif: (e as Error).message };
      }
    } else {
      result.skipped = {
        ...result.skipped,
        avif: fmt === 'avif' ? '原图已是 AVIF' : 'GIF 不支持 AVIF 动画',
      };
    }

    return result;
  }

  /**
   * 从已 resize 的预览图 buffer 生成 avif 变体（webp 已经是 generatePreview 的输出）。
   */
  async generatePreviewAvif(
    previewBuffer: Buffer,
    quality: number = this.options.avifQuality ?? 55,
  ): Promise<Buffer | undefined> {
    try {
      return await sharp(previewBuffer).avif({ quality }).toBuffer();
    } catch (e) {
      this.options.logger?.warn('[SharpProcessor] 预览 avif 变体生成失败', {
        error: (e as Error).message,
      });
      return undefined;
    }
  }
}
