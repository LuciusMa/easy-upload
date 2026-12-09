import type { ImageRecord, VariantFormat, VariantRole } from '@/api/types';
import { replaceUrlExt } from './url';
import { parseVariantDetails } from './variants';

/**
 * 计算删除确认弹窗里需要展示的远程文件 key。
 * 与后端 collectDeleteTargets 保持一致：优先读变种明细（只取 done），
 * 旧数据没有明细时回退到历史命名规则。
 */
export function collectDeleteTargetKeys(image: ImageRecord): string[] {
  const list: string[] = [];
  const seen = new Set<string>();
  const add = (key: string | null | undefined): void => {
    if (!key || seen.has(key)) return;
    seen.add(key);
    list.push(key);
  };

  add(image.remote_key);

  const details = parseVariantDetails(image.variant_details);
  if (details.length > 0) {
    const order: Array<[VariantRole, VariantFormat]> = [
      ['original', 'webp'],
      ['original', 'avif'],
      ['preview', 'webp'],
      ['preview', 'avif'],
    ];
    for (const [role, format] of order) {
      const detail = details.find((d) => d.role === role && d.format === format);
      if (detail?.status === 'done') add(detail.key);
    }
    if (image.preview_remote_key && image.preview_remote_key !== image.remote_key) {
      add(image.preview_remote_key);
    }
    return list;
  }

  // 不依赖 variants_generated：同步入库的记录该字段为 0，但远端可能仍有变种
  const dot = image.remote_key.lastIndexOf('.');
  const ext = dot >= 0 ? image.remote_key.slice(dot).toLowerCase() : '';
  const isWebp = ext === '.webp';
  const isAvif = ext === '.avif';
  const isGif = ext === '.gif';
  if (!isWebp && !isAvif) add(replaceUrlExt(image.remote_key, 'webp'));
  if (!isAvif && !isGif) add(replaceUrlExt(image.remote_key, 'avif'));

  if (image.preview_remote_key && image.preview_remote_key !== image.remote_key) {
    add(image.preview_remote_key);
    add(replaceUrlExt(image.preview_remote_key, 'avif'));
  }

  return list;
}
