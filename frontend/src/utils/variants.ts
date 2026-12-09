import type {
  ImageRecord,
  VariantDetail,
  VariantFormat,
  VariantRole,
  VariantStatus,
} from '@/api/types';
import { replaceUrlExt } from './url';

/**
 * 变种明细解析与地址解析。
 *
 * 新数据带变种明细，地址直接取明细里的 url；
 * 旧数据没有明细，回退到按命名规则推导，保持既有展示行为。
 */

export function parseVariantDetails(json?: string | null): VariantDetail[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is VariantDetail =>
        typeof item === 'object' &&
        item !== null &&
        typeof (item as VariantDetail).key === 'string' &&
        typeof (item as VariantDetail).role === 'string' &&
        typeof (item as VariantDetail).format === 'string',
    );
  } catch {
    return [];
  }
}

export interface VariantEntry {
  /** 可访问地址；null 表示该变种不存在或不该显示 */
  url: string | null;
  /** done/skipped/failed；unknown 表示旧数据无明细，按规则推导 */
  status: VariantStatus | 'unknown';
  muted: boolean;
}

function isExt(url: string, ext: string): boolean {
  return new RegExp(`\\.${ext}(\\?|#|$)`, 'i').test(url);
}

/** 旧规则：同目录换扩展名 + _previews 目录 */
function legacyEntry(
  img: ImageRecord,
  role: VariantRole,
  format: VariantFormat,
): VariantEntry | null {
  const base = role === 'preview' ? (img.preview_url ?? img.original_url) : img.original_url;
  // base 本身已是目标格式时无需额外 source（fallback 直接用它）
  if (isExt(base, format)) return null;
  return { url: replaceUrlExt(base, format), status: 'unknown', muted: img.variants_generated !== 1 };
}

export function variantEntry(
  img: ImageRecord,
  role: VariantRole,
  format: VariantFormat,
): VariantEntry | null {
  const details = parseVariantDetails(img.variant_details);
  if (details.length === 0) return legacyEntry(img, role, format);

  const detail = details.find((d) => d.role === role && d.format === format);
  if (!detail) return { url: null, status: 'skipped', muted: true };
  if (detail.status !== 'done') {
    return { url: null, status: detail.status, muted: true };
  }
  return { url: detail.url ?? null, status: 'done', muted: false };
}

/** 缩略图 fallback 地址：预览图优先，没有则用原图 */
export function previewFallbackUrl(img: ImageRecord): string {
  return img.preview_url ?? img.original_url;
}
