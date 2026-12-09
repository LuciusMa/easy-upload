/**
 * 数据库 Schema 定义。
 * 当前只维护 SQLite 版本；schema 版本 9。
 *
 * MySQL 已搁置：不在此处维护 MySQL DDL。
 * 未来接入其他数据库时，在对应 Repository 实现旁边维护自己的 schema，
 * 不要在业务层或本文件里混入多数据库方言。
 */

export const SCHEMA_VERSION = 9;

export const SQLITE_DDL = `
CREATE TABLE IF NOT EXISTS provider_configs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_type TEXT NOT NULL,
  name TEXT NOT NULL,
  credentials_encrypted TEXT NOT NULL,
  settings_json TEXT NOT NULL DEFAULT '{}',
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_provider_configs_type ON provider_configs(provider_type);
CREATE INDEX IF NOT EXISTS idx_provider_configs_active ON provider_configs(is_active);

CREATE TABLE IF NOT EXISTS folders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_config_id INTEGER NOT NULL REFERENCES provider_configs(id) ON DELETE CASCADE,
  parent_id INTEGER REFERENCES folders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  remote_path TEXT NOT NULL,
  image_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider_config_id, remote_path)
);
CREATE INDEX IF NOT EXISTS idx_folders_parent ON folders(provider_config_id, parent_id);

CREATE TABLE IF NOT EXISTS images (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_config_id INTEGER NOT NULL REFERENCES provider_configs(id) ON DELETE CASCADE,
  folder_id INTEGER REFERENCES folders(id) ON DELETE SET NULL,
  original_name TEXT NOT NULL,
  remote_key TEXT NOT NULL,
  preview_remote_key TEXT,
  original_url TEXT NOT NULL,
  preview_url TEXT,
  original_size INTEGER NOT NULL,
  preview_size INTEGER,
  content_type TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  folder_path TEXT NOT NULL DEFAULT '',
  content_hash TEXT,
  tags TEXT,
  uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_synced_at TEXT,
  variants_generated INTEGER NOT NULL DEFAULT 0,
  variant_details TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider_config_id, remote_key)
);
CREATE INDEX IF NOT EXISTS idx_images_provider ON images(provider_config_id);
CREATE INDEX IF NOT EXISTS idx_images_folder ON images(folder_id);
CREATE INDEX IF NOT EXISTS idx_images_uploaded ON images(uploaded_at DESC);
CREATE INDEX IF NOT EXISTS idx_images_synced ON images(last_synced_at);
CREATE INDEX IF NOT EXISTS idx_images_content_hash ON images(provider_config_id, content_hash);

CREATE TABLE IF NOT EXISTS deletion_residuals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_config_id INTEGER NOT NULL REFERENCES provider_configs(id) ON DELETE CASCADE,
  image_id INTEGER,
  original_name TEXT NOT NULL,
  original_remote_key TEXT NOT NULL,
  remote_key TEXT NOT NULL,
  file_type TEXT NOT NULL,
  error_message TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  last_attempt_at TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  resolved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider_config_id, remote_key)
);
CREATE INDEX IF NOT EXISTS idx_residuals_status ON deletion_residuals(provider_config_id, status);

CREATE TABLE IF NOT EXISTS sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_config_id INTEGER NOT NULL REFERENCES provider_configs(id) ON DELETE CASCADE,
  provider_type TEXT NOT NULL,
  sync_type TEXT NOT NULL DEFAULT 'manual',
  status TEXT NOT NULL DEFAULT 'running',
  error_message TEXT,
  warning_message TEXT,
  objects_added INTEGER NOT NULL DEFAULT 0,
  objects_updated INTEGER NOT NULL DEFAULT 0,
  objects_removed INTEGER NOT NULL DEFAULT 0,
  started_at TEXT NOT NULL DEFAULT (datetime('now')),
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_sync_logs_recent ON sync_logs(provider_config_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_sync_logs_status ON sync_logs(status);

CREATE TABLE IF NOT EXISTS upload_tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider_config_id INTEGER NOT NULL REFERENCES provider_configs(id) ON DELETE CASCADE,
  batch_id TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'pending',
  total_files INTEGER NOT NULL DEFAULT 0,
  completed_files INTEGER NOT NULL DEFAULT 0,
  failed_files INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  started_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_upload_tasks_status ON upload_tasks(status);
CREATE INDEX IF NOT EXISTS idx_upload_tasks_provider ON upload_tasks(provider_config_id);

CREATE TABLE IF NOT EXISTS upload_task_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id INTEGER NOT NULL REFERENCES upload_tasks(id) ON DELETE CASCADE,
  local_path TEXT NOT NULL,
  relative_path TEXT NOT NULL,
  original_name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  progress INTEGER NOT NULL DEFAULT 0,
  error_message TEXT,
  image_id INTEGER REFERENCES images(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_upload_task_files_task ON upload_task_files(task_id, status);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`;
