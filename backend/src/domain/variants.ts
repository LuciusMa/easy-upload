import type { VariantDetail, VariantFormat, VariantRole } from './entities.js';

/**
 * 变种明细的解析与统计工具。
 * 明细以 JSON 形式存放在 `images.variant_details`，旧数据可能为空，
 * 此时调用方应回退到按命名规则推导（见 deletion.ts）。
 */

const EMPTY = '[]';

/** 图床关闭派生文件时写入明细与错误提示的统一文案 */
export const DERIVATIVES_DISABLED_REASON = '该图床已关闭派生文件';

/** 图床是否开启派生文件生成（缺省视为开启） */
export function areDerivativesEnabled(
  settings?: { generateDerivatives?: boolean } | null,
): boolean {
  return settings?.generateDerivatives !== false;
}

export function parseVariantDetails(json: string | null | undefined): VariantDetail[] {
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

export function serializeVariantDetails(list: VariantDetail[]): string {
  return list.length === 0 ? EMPTY : JSON.stringify(list);
}

export function findVariant(
  list: VariantDetail[],
  role: VariantRole,
  format: VariantFormat,
): VariantDetail | undefined {
  return list.find((v) => v.role === role && v.format === format);
}

/** 成功生成的变种数量，用于回填 `variants_generated` 字段 */
export function countGenerated(list: VariantDetail[]): number {
  return list.filter((v) => v.status === 'done').length;
}
