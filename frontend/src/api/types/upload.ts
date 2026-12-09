export interface UploadStartResult {
  batchId: string;
  totalFiles: number;
}

export interface UploadTaskRecord {
  id: number;
  provider_config_id: number;
  batch_id: string;
  status: 'pending' | 'running' | 'completed' | 'cancelled' | 'failed';
  total_files: number;
  completed_files: number;
  failed_files: number;
  error_message: string | null;
  started_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface UploadTaskFileRecord {
  id: number;
  task_id: number;
  local_path: string;
  relative_path: string;
  original_name: string;
  status: UploadFileStatus;
  progress: number;
  error_message: string | null;
  image_id: number | null;
  /** 秒传命中时附带的已有图片链接 */
  dedupOriginalUrl?: string;
  dedupPreviewUrl?: string | null;
  created_at: string;
  updated_at: string;
}

export interface UploadTaskStatusResult {
  task: UploadTaskRecord;
  files: UploadTaskFileRecord[];
}

export type UploadFileStatus =
  | 'pending'
  | 'dedup_hit'
  | 'compressing'
  | 'uploading'
  | 'done'
  | 'failed'
  | 'skipped';

export interface FileProgressEvent {
  batchId: string;
  fileId: number;
  relativePath: string;
  status: string;
  progress: number;
  error?: string;
  imageId?: number;
  dedupHit?: boolean;
  dedupOriginalUrl?: string;
  dedupPreviewUrl?: string | null;
}

export interface TaskProgressEvent {
  batchId: string;
  status: string;
  totalFiles: number;
  completedFiles: number;
  failedFiles: number;
}

export type ProgressEvent =
  | ({ type: 'subscribed' } & { batchId: string })
  | ({ type: 'pong' })
  | ({ type: 'file' } & FileProgressEvent)
  | ({ type: 'task' } & TaskProgressEvent);
