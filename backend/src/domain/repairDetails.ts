import type { ImageRecord, VariantDetail, VariantFormat, VariantRole } from './entities.js';
import { buildDerivedKey, extOf, replaceKeyExt } from './naming.js';
import { collectDeleteTargets } from './deletion.js';
import { findVariant, parseVariantDetails } from './variants.js';

/** 生成派生文件 URL 所需的图床能力，避免领域层依赖具体服务实现 */
export interface VariantUrlProvider {
  getOriginalURL(key: string): string;
  getPreviewURL(key: string): string;
}

export interface RepairNeedsOptions {
  /** 补齐预览图 webp + avif */
  preview: boolean;
  /** 补齐原图 webp / avif 变体 */
  variants: boolean;
  /** 无视已有文件，全部重新生成 */
  force: boolean;
}

export interface RepairNeeds {
  previewWebp: boolean;
  previewAvif: boolean;
  originalWebp: boolean;
  originalAvif: boolean;
}

/** 根据远端对象判断本次需要补齐哪些派生文件（纯计算，用于修复流水线） */
export function planRepairNeeds(
  img: ImageRecord,
  remoteKeys: Set<string>,
  options: RepairNeedsOptions,
): RepairNeeds {
  // 判断必须基于「原始明细」，不能基于补全后的明细：
  // 补全后的明细会把远端不存在的旧派生文件记为 skipped，若据此判断会误判为已完成。
  const details = parseVariantDetails(img.variant_details);

  const independentPreview =
    !!img.preview_remote_key && img.preview_remote_key !== img.remote_key;
  const previewWebpOk =
    (independentPreview && remoteKeys.has(img.preview_remote_key!)) ||
    isVariantUsable(details, 'preview', 'webp');
  const previewAvifKey = buildDerivedKey(img.remote_key, 'preview', 'avif');
  const legacyPreviewAvifKey = img.preview_remote_key
    ? replaceKeyExt(img.preview_remote_key, 'avif')
    : null;
  const previewAvifOk =
    isVariantUsable(details, 'preview', 'avif') ||
    remoteKeys.has(previewAvifKey) ||
    (legacyPreviewAvifKey !== null && remoteKeys.has(legacyPreviewAvifKey));

  const originalWebpOk =
    isVariantUsable(details, 'original', 'webp') ||
    remoteKeys.has(buildDerivedKey(img.remote_key, 'original', 'webp')) ||
    remoteKeys.has(replaceKeyExt(img.remote_key, 'webp'));
  const originalAvifOk =
    isVariantUsable(details, 'original', 'avif') ||
    remoteKeys.has(buildDerivedKey(img.remote_key, 'original', 'avif')) ||
    remoteKeys.has(replaceKeyExt(img.remote_key, 'avif'));

  const ext = extOf(img.remote_key);
  return {
    previewWebp: options.preview && (options.force || !previewWebpOk),
    previewAvif: options.preview && (options.force || !previewAvifOk),
    originalWebp: options.variants && ext !== 'webp' && (options.force || !originalWebpOk),
    originalAvif:
      options.variants && ext !== 'avif' && ext !== 'gif' && (options.force || !originalAvifOk),
  };
}

export function hasRepairWork(needs: RepairNeeds): boolean {
  return needs.previewWebp || needs.previewAvif || needs.originalWebp || needs.originalAvif;
}

/** done 或按规则 skipped 都算已处理，failed / 缺失才算需要修复 */
export function isVariantUsable(
  details: VariantDetail[],
  role: VariantRole,
  format: VariantFormat,
): boolean {
  const detail = findVariant(details, role, format);
  return detail?.status === 'done' || detail?.status === 'skipped';
}

/** 预览是否完整（webp 主体 + avif 变体） */
export function isPreviewComplete(img: ImageRecord, details: VariantDetail[]): boolean {
  // 已有独立预览文件，或明细记录了规则性跳过（小图复用原图）
  const webpDone =
    (!!img.preview_remote_key && img.preview_remote_key !== img.remote_key) ||
    isVariantUsable(details, 'preview', 'webp');
  return webpDone && isVariantUsable(details, 'preview', 'avif');
}

/** 原图变体是否完整（按原图格式决定该有哪些） */
export function areVariantsComplete(img: ImageRecord, details: VariantDetail[]): boolean {
  const ext = extOf(img.remote_key);
  if (ext !== 'webp' && !isVariantUsable(details, 'original', 'webp')) return false;
  if (ext !== 'avif' && ext !== 'gif' && !isVariantUsable(details, 'original', 'avif')) {
    return false;
  }
  return true;
}

/**
 * 构造变种明细基础列表。
 * 已有明细直接沿用；旧记录没有明细时，把远端真实存在的派生文件补成 done，
 * 避免后续删除时漏掉这些对象。
 */
export function buildBaseDetails(
  img: ImageRecord,
  urls: VariantUrlProvider,
  remoteKeys: Set<string>,
): VariantDetail[] {
  const existing = parseVariantDetails(img.variant_details);
  if (existing.length > 0) return existing;

  const details: VariantDetail[] = [];
  for (const target of collectDeleteTargets(img)) {
    if (target.fileType === 'original') continue;
    const mapped = mapFileType(target.fileType);
    if (!mapped) continue;
    const exists = remoteKeys.has(target.remoteKey);
    details.push({
      role: mapped.role,
      format: mapped.format,
      key: target.remoteKey,
      url:
        mapped.role === 'preview'
          ? urls.getPreviewURL(target.remoteKey)
          : urls.getOriginalURL(target.remoteKey),
      status: exists ? 'done' : 'skipped',
      reason: exists ? undefined : '未发现该派生文件',
    });
  }
  return details;
}

/** 按 role + format 覆盖或追加一条明细 */
export function setVariantDetail(
  details: VariantDetail[],
  role: VariantRole,
  format: VariantFormat,
  value: Omit<VariantDetail, 'role' | 'format'>,
): void {
  const index = details.findIndex((d) => d.role === role && d.format === format);
  const next: VariantDetail = { role, format, ...value };
  if (index >= 0) details[index] = next;
  else details.push(next);
}

function mapFileType(
  fileType: ReturnType<typeof collectDeleteTargets>[number]['fileType'],
): { role: VariantRole; format: VariantFormat } | null {
  switch (fileType) {
    case 'original_variant_webp':
      return { role: 'original', format: 'webp' };
    case 'original_variant_avif':
      return { role: 'original', format: 'avif' };
    case 'preview':
      return { role: 'preview', format: 'webp' };
    case 'preview_variant_avif':
      return { role: 'preview', format: 'avif' };
    default:
      return null;
  }
}
