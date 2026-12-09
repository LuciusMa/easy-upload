export interface ImageRecord {
  id: number;
  provider_config_id: number;
  folder_id: number | null;
  original_name: string;
  remote_key: string;
  preview_remote_key: string | null;
  original_url: string;
  preview_url: string | null;
  original_size: number;
  preview_size: number | null;
  content_type: string;
  width: number | null;
  height: number | null;
  folder_path: string;
  content_hash: string | null;
  tags: string | null;
  uploaded_at: string;
  last_synced_at: string | null;
  variants_generated: number;
  /** 变种明细（JSON 数组），旧数据可能为空 */
  variant_details?: string;
  created_at: string;
  updated_at: string;
}

export type VariantStatus = 'done' | 'skipped' | 'failed';
export type VariantRole = 'original' | 'preview';
export type VariantFormat = 'webp' | 'avif';

export interface VariantDetail {
  role: VariantRole;
  format: VariantFormat;
  key: string;
  url?: string;
  status: VariantStatus;
  reason?: string;
  bytes?: number;
  width?: number;
  height?: number;
}

export interface ImageListResult {
  items: ImageRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface RepairSummary {
  total: number;
  missingPreview: number;
  missingVariants: number;
}

export interface RepairOptions {
  preview: boolean;
  variants: boolean;
  force: boolean;
}

export type RepairTaskStatus = 'running' | 'completed' | 'failed';

export interface RepairTask {
  taskId: string;
  providerConfigId: number;
  status: RepairTaskStatus;
  totalImages: number;
  processedImages: number;
  updatedImages: number;
  skippedImages: number;
  failedCount: number;
  currentName: string | null;
  failedImageDetails: { id: number; name: string; error: string }[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}
