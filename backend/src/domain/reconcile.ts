import path from 'node:path';
import type {
  ImageRecord,
  VariantDetail,
  VariantFormat,
  VariantRole,
} from './entities.js';
import type { ListObjectResult } from './IImageProvider.js';
import { isDerivedKey, replaceKeyExt } from './naming.js';
import { parseVariantDetails } from './variants.js';

/**
 * 对账的纯计算逻辑：给定「本地资产」与「远端对象」，产出差异条目。
 * 不做任何写操作，也不访问网络，便于单测。
 */

export type DiffKind =
  | 'missing'
  | 'orphan'
  | 'foreign_original'
  | 'size_mismatch'
  | 'legacy_variant';

export const DIFF_KINDS: DiffKind[] = [
  'missing',
  'size_mismatch',
  'legacy_variant',
  'orphan',
  'foreign_original',
];

export interface ReconcileItem {
  kind: DiffKind;
  key: string;
  /** 远端实际大小 */
  size?: number;
  /** 明细记录的大小 */
  expectedSize?: number;
  assetId?: number;
  originalName?: string;
  /** 疑似历史派生对象时给出角色与格式，供采纳动作写入明细 */
  role?: VariantRole;
  format?: VariantFormat;
  /** 展示用说明 */
  note?: string;
}

export interface ReconcileScopeResult {
  /** 作用域路径；'' 表示根目录 */
  folderPath: string;
  items: ReconcileItem[];
  counts: Record<DiffKind, number>;
}

export function emptyCounts(): Record<DiffKind, number> {
  return {
    missing: 0,
    orphan: 0,
    foreign_original: 0,
    size_mismatch: 0,
    legacy_variant: 0,
  };
}

function addCount(target: Record<DiffKind, number>, kind: DiffKind, delta = 1): void {
  target[kind] = (target[kind] ?? 0) + delta;
}

interface ExpectedEntry {
  asset: ImageRecord;
  detail?: VariantDetail;
}

interface LegacyCandidate {
  key: string;
  role: VariantRole;
  format: VariantFormat;
}

function formatOfKey(key: string): VariantFormat {
  return path.extname(key).toLowerCase() === '.avif' ? 'avif' : 'webp';
}

/**
 * 历史规则下的派生对象候选：同目录换扩展名 + `_previews` 目录。
 * 只对没有变种明细的旧记录生成，用于把存量变种识别为「疑似历史派生」而不是「外来原图」。
 *
 * 「识别」与「采纳」共用本映射：对账条目里的 role/format 由此得出，
 * 采纳动作据此写入变种明细，避免两处规则漂移。
 */
function legacyCandidates(asset: ImageRecord): LegacyCandidate[] {
  const list: LegacyCandidate[] = [];
  const add = (key: string, role: VariantRole): void => {
    if (!key || list.some((c) => c.key === key)) return;
    list.push({ key, role, format: formatOfKey(key) });
  };
  // 不使用 variants_generated 作为门禁：该字段历史上是常量或由同步写 0，
  // 不可靠；只要远端存在同 stem 的 webp/avif，就应识别为历史派生对象。
  const ext = path.extname(asset.remote_key).toLowerCase();
  const isWebp = ext === '.webp';
  const isAvif = ext === '.avif';
  const isGif = ext === '.gif';
  if (!isWebp && !isAvif) add(replaceKeyExt(asset.remote_key, 'webp'), 'original');
  if (!isAvif && !isGif) add(replaceKeyExt(asset.remote_key, 'avif'), 'original');
  if (asset.preview_remote_key && asset.preview_remote_key !== asset.remote_key) {
    add(asset.preview_remote_key, 'preview');
    add(replaceKeyExt(asset.preview_remote_key, 'avif'), 'preview');
  }
  return list;
}

function collectLegacyCandidates(asset: ImageRecord): string[] {
  return legacyCandidates(asset).map((c) => c.key);
}

/** 判断远端 key 是否为该资产的历史派生对象，是则返回角色与格式 */
export function classifyLegacyKey(
  asset: ImageRecord,
  key: string,
): { role: VariantRole; format: VariantFormat } | null {
  const hit = legacyCandidates(asset).find((c) => c.key === key);
  return hit ? { role: hit.role, format: hit.format } : null;
}

/** 对一个作用域计算差异 */
export function diffScope(
  assets: ImageRecord[],
  remote: ListObjectResult[],
  folderPath: string,
): ReconcileScopeResult {
  const expected = new Map<string, ExpectedEntry>();
  const legacy = new Map<string, ImageRecord>();

  for (const asset of assets) {
    expected.set(asset.remote_key, { asset });
    const details = parseVariantDetails(asset.variant_details);
    if (details.length === 0) {
      for (const key of collectLegacyCandidates(asset)) {
        if (!legacy.has(key)) legacy.set(key, asset);
      }
      continue;
    }
    for (const detail of details) {
      if (detail.status !== 'done') continue;
      expected.set(detail.key, { asset, detail });
    }
    if (asset.preview_remote_key && !expected.has(asset.preview_remote_key)) {
      expected.set(asset.preview_remote_key, { asset });
    }
  }

  const items: ReconcileItem[] = [];
  const seen = new Set<string>();

  for (const obj of remote) {
    const key = obj.remoteKey;
    if (!key || key.endsWith('/')) continue;

    const entry = expected.get(key);
    if (entry) {
      seen.add(key);
      if (entry.detail?.bytes !== undefined && entry.detail.bytes !== obj.size) {
        items.push({
          kind: 'size_mismatch',
          key,
          size: obj.size,
          expectedSize: entry.detail.bytes,
          assetId: entry.asset.id,
          originalName: entry.asset.original_name,
        });
      }
      continue;
    }

    const legacyAsset = legacy.get(key);
    if (legacyAsset) {
      const classified = classifyLegacyKey(legacyAsset, key);
      items.push({
        kind: 'legacy_variant',
        key,
        size: obj.size,
        assetId: legacyAsset.id,
        originalName: legacyAsset.original_name,
        ...(classified ?? {}),
        note: '旧命名规则下的派生对象，确认后可纳入明细',
      });
      continue;
    }

    if (isDerivedKey(key)) {
      items.push({ kind: 'orphan', key, size: obj.size, note: '派生目录下没有对应资产' });
    } else {
      items.push({ kind: 'foreign_original', key, size: obj.size, note: '远端存在但本地无记录' });
    }
  }

  for (const [key, entry] of expected) {
    if (seen.has(key)) continue;
    items.push({
      kind: 'missing',
      key,
      assetId: entry.asset.id,
      originalName: entry.asset.original_name,
      note: entry.detail ? '变种已标记生成，但远端不存在' : '资产原图或预览在远端不存在',
    });
  }

  items.sort((a, b) => {
    const byKind = DIFF_KINDS.indexOf(a.kind) - DIFF_KINDS.indexOf(b.kind);
    return byKind !== 0 ? byKind : a.key.localeCompare(b.key);
  });

  const counts = emptyCounts();
  for (const item of items) addCount(counts, item.kind);

  return { folderPath, items, counts };
}

/** 取 key 的顶层目录名；根目录对象返回 '' */
export function topLevelOf(key: string): string {
  const idx = key.indexOf('/');
  return idx < 0 ? '' : key.slice(0, idx);
}
