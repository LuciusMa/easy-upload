export interface SyncLogRecord {
  id: number;
  provider_config_id: number;
  provider_type: string;
  sync_type: 'manual' | 'auto';
  status: 'running' | 'completed' | 'failed';
  error_message: string | null;
  warning_message: string | null;
  objects_added: number;
  objects_updated: number;
  objects_removed: number;
  started_at: string;
  completed_at: string | null;
  created_at: string;
}

export interface SyncResult {
  syncLogId: number;
  status: string;
  added: number;
  updated: number;
  removed: number;
  warning?: string;
  error?: string;
}
