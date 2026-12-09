export type DeletionFileType =
  | 'original_variant_webp'
  | 'original_variant_avif'
  | 'preview'
  | 'preview_variant_avif';

export interface DeletionResidualRecord {
  id: number;
  provider_config_id: number;
  image_id: number | null;
  original_name: string;
  original_remote_key: string;
  remote_key: string;
  file_type: DeletionFileType;
  error_message: string | null;
  attempts: number;
  last_attempt_at: string | null;
  status: 'pending' | 'resolved';
  resolved_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface DeleteImageResult {
  deleted: boolean;
  deletedFiles: number;
  residuals: DeletionResidualRecord[];
}

export type FolderDeletionTaskStatus = 'running' | 'completed' | 'failed';

export interface FolderDeletionTask {
  taskId: string;
  folderId: number;
  folderName: string;
  folderPath: string;
  providerConfigId: number;
  status: FolderDeletionTaskStatus;
  totalImages: number;
  processedImages: number;
  failedCount: number;
  deletedFiles: number;
  deletedFolders: number;
  currentName: string | null;
  residuals: DeletionResidualRecord[];
  failedImageDetails: { id: number; name: string; error: string }[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

export interface DeletionResidualListResult {
  items: DeletionResidualRecord[];
  total: number;
  page: number;
  pageSize: number;
}

export interface ResidualRetryResult {
  id: number;
  remoteKey: string;
  status: 'resolved' | 'failed';
  error?: string;
}
