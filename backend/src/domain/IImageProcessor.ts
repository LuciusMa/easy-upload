/**
 * 图片处理抽象接口。
 */

export interface ImageMetadata {
  width: number;
  height: number;
  format: string;
  hasAlpha: boolean;
}

export interface PreviewResult {
  /** 预览图 Buffer（WebP） */
  buffer: Buffer;
  width: number;
  height: number;
  /** true 表示原图已足够小，调用方应直接使用原图作为预览（不再单独上传预览图） */
  skipped: boolean;
}

/**
 * 原图级变体生成结果。
 * `skipped` 表示规则上不该生成，`errors` 表示生成失败，两者必须可区分。
 */
export interface VariantsResult {
  webp?: Buffer;
  avif?: Buffer;
  skipped?: { webp?: string; avif?: string };
  errors?: { webp?: string; avif?: string };
}

export interface IImageProcessor {
  /** 读取图片元数据；非图片或损坏时抛错 */
  getMetadata(file: Buffer): Promise<ImageMetadata>;

  /**
   * 生成预览图。
   * - EXIF 方向自动修正
   * - 最长边超过 maxEdge 才缩放，否则仅转码（早停：原图小于 skipBelowKB 时 skipped=true）
   * - 输出 WebP；PNG 透明通道保留
   */
  generatePreview(file: Buffer, opts: { maxEdge: number; quality: number; skipBelowKB: number }): Promise<PreviewResult>;

  /** 生成原图级 webp + avif 变体（不 resize，保持原始分辨率）。原图已是某格式时跳过对应变体。 */
  generateOriginalVariants(file: Buffer, originalMime?: string, quality?: number): Promise<VariantsResult>;

  /** 从已 resize 的预览图 buffer 生成 avif 变体 */
  generatePreviewAvif(previewBuffer: Buffer, quality?: number): Promise<Buffer | undefined>;
}

/** 支持的图片 MIME 类型 */
export const SUPPORTED_IMAGE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/tiff',
  'image/svg+xml',
]);

export const PREVIEW_CONTENT_TYPE = 'image/webp';
