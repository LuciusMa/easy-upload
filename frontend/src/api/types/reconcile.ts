import type { VariantFormat, VariantRole } from './image.js';

export type DiffKind =
  | 'missing'
  | 'orphan'
  | 'foreign_original'
  | 'size_mismatch'
  | 'legacy_variant';

export interface ReconcileItem {
  kind: DiffKind;
  key: string;
  size?: number;
  expectedSize?: number;
  assetId?: number;
  originalName?: string;
  /** 疑似历史派生对象时由后端给出角色与格式 */
  role?: VariantRole;
  format?: VariantFormat;
  note?: string;
}

export interface ReconcileScopeResult {
  folderPath: string;
  items: ReconcileItem[];
  counts: Record<DiffKind, number>;
}

export interface ReconcileReport {
  providerConfigId: number;
  scope: 'folder' | 'all';
  folderPath: string | null;
  scannedObjects: number;
  assetCount: number;
  counts: Record<DiffKind, number>;
  scopes: ReconcileScopeResult[];
}

export interface AdoptLegacyResult {
  providerConfigId: number;
  folderPath: string | null;
  adoptedAssets: number;
  adoptedVariants: number;
  skipped: number;
}
