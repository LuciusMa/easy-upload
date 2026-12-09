/**
 * 领域实体类型。与数据库表一一对应。
 * 时间字段在 Repository 层统一序列化为 ISO 字符串。
 */

export type ProviderType = 'github' | 'cloudflare_r2';

export interface ProviderConfigRecord {
  id: number;
  provider_type: ProviderType;
  name: string;
  credentials_encrypted: string;
  settings_json: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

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
  /** 变种明细（JSON 数组）。旧数据可能为空，此时回退到按命名规则推导。 */
  variant_details?: string;
  created_at: string;
  updated_at: string;
}

export type VariantStatus = 'done' | 'skipped' | 'failed';
export type VariantRole = 'original' | 'preview';
export type VariantFormat = 'webp' | 'avif';

/**
 * 单个派生对象的真实状态。
 * `skipped` 表示规则上不该生成，`failed` 表示本该生成但失败，两者必须可区分。
 */
export interface VariantDetail {
  role: VariantRole;
  format: VariantFormat;
  /** 远端 key；秒传复用时指向已有对象的 key */
  key: string;
  /** 完整访问地址，前端直接使用，不再自行拼接 */
  url?: string;
  status: VariantStatus;
  /** skipped / failed 必填 */
  reason?: string;
  bytes?: number;
  width?: number;
  height?: number;
}

export interface FolderRecord {
  id: number;
  provider_config_id: number;
  parent_id: number | null;
  name: string;
  remote_path: string;
  image_count: number;
  created_at: string;
  updated_at: string;
}

export interface SyncLogRecord {
  id: number;
  provider_config_id: number;
  provider_type: string;
  sync_type: 'manual' | 'auto';
  status: 'running' | 'completed' | 'failed';
  error_message: string | null;
  /** 同步完成但存在需要提醒的情况（如列表骤降触发移除保护） */
  warning_message: string | null;
  objects_added: number;
  objects_updated: number;
  objects_removed: number;
  started_at: string;
  completed_at: string | null;
  created_at: string;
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

export type UploadFileStatus =
  | 'pending'
  | 'dedup_hit'
  | 'compressing'
  | 'uploading'
  | 'done'
  | 'failed'
  | 'skipped';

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
  created_at: string;
  updated_at: string;
}

export interface UserRecord {
  id: number;
  username: string;
  password_hash: string;
  /** 1 表示仍在使用初始密码，登录后必须修改后才能访问其他接口 */
  must_change_password: number;
  created_at: string;
  updated_at: string;
}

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

// ============ Provider 配置明文结构 ============

export interface GitHubCredentials {
  token: string;
}

export type CdnType = 'raw' | 'jsdelivr' | 'custom';

export interface GitHubSettings {
  owner: string;
  repo: string;
  branch: string;
  remoteDir?: string;
  cdnType: CdnType;
  customDomain?: string;
  namingStrategy?: NamingStrategy;
  conflictStrategy?: ConflictStrategy;
  /** 是否生成预览图与 WebP/AVIF 派生文件，默认 true */
  generateDerivatives?: boolean;
}

export interface R2Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  accountId: string;
}

export interface R2Settings {
  bucket: string;
  customDomain?: string;
  remoteDir?: string;
  namingStrategy?: NamingStrategy;
  conflictStrategy?: ConflictStrategy;
  /** 是否生成预览图与 WebP/AVIF 派生文件，默认 true */
  generateDerivatives?: boolean;
}

export type NamingStrategy = 'keep' | 'timestamp' | 'hash';
export type ConflictStrategy = 'rename' | 'skip' | 'overwrite';
