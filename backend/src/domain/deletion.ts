import path from 'node:path';
import type {
  DeletionFileType,
  ImageRecord,
  VariantFormat,
  VariantRole,
} from './entities.js';
import { replaceKeyExt } from './naming.js';
import { findVariant, parseVariantDetails } from './variants.js';

export interface DeleteTarget {
  remoteKey: string;
  fileType: DeletionFileType | 'original';
}

/** 删除顺序固定：原图变体 → 预览图 → 预览变体，保证原图先删 */
const VARIANT_ORDER: Array<[VariantRole, VariantFormat]> = [
  ['original', 'webp'],
  ['original', 'avif'],
  ['preview', 'webp'],
  ['preview', 'avif'],
];

function fileTypeOf(role: VariantRole, format: VariantFormat): DeletionFileType {
  if (role === 'original') {
    return format === 'webp' ? 'original_variant_webp' : 'original_variant_avif';
  }
  return format === 'webp' ? 'preview' : 'preview_variant_avif';
}

/**
 * 计算一张图片需要从图床删除的全部对象。
 *
 * 优先使用变种明细（真实状态），旧数据没有明细时回退到按命名规则推导。
 */
export function collectDeleteTargets(img: ImageRecord): DeleteTarget[] {
  const targets: DeleteTarget[] = [];
  const seen = new Set<string>();

  const add = (remoteKey: string, fileType: DeleteTarget['fileType']): void => {
    if (!remoteKey || seen.has(remoteKey)) return;
    seen.add(remoteKey);
    targets.push({ remoteKey, fileType });
  };

  add(img.remote_key, 'original');

  const details = parseVariantDetails(img.variant_details);
  if (details.length > 0) {
    for (const [role, format] of VARIANT_ORDER) {
      const detail = findVariant(details, role, format);
      if (detail?.status === 'done') add(detail.key, fileTypeOf(role, format));
    }
    // 明细未覆盖预览主对象时兜底（例如历史数据补预览后只更新了字段）
    if (img.preview_remote_key && img.preview_remote_key !== img.remote_key) {
      add(img.preview_remote_key, 'preview');
    }
    return targets;
  }

  // 旧规则：同目录换扩展名 + _previews 目录。
  // 不依赖 variants_generated：同步入库的记录该字段为 0，但远端可能仍有变种，
  // 漏删会留下孤儿对象；删除不存在的 key 由图床视为成功。
  const ext = path.extname(img.remote_key).toLowerCase();
  const isWebp = ext === '.webp';
  const isAvif = ext === '.avif';
  const isGif = ext === '.gif';
  if (!isWebp && !isAvif) {
    add(replaceKeyExt(img.remote_key, 'webp'), 'original_variant_webp');
  }
  if (!isAvif && !isGif) {
    add(replaceKeyExt(img.remote_key, 'avif'), 'original_variant_avif');
  }

  if (img.preview_remote_key && img.preview_remote_key !== img.remote_key) {
    add(img.preview_remote_key, 'preview');
    add(replaceKeyExt(img.preview_remote_key, 'avif'), 'preview_variant_avif');
  }

  return targets;
}
