import type {
  DeletionFileType,
  DeletionResidualRecord,
  FolderRecord,
  ImageRecord,
  ProviderConfigRecord,
  SyncLogRecord,
  UploadTaskFileRecord,
  UploadTaskRecord,
  UserRecord,
} from './entities.js';

/**
 * 数据库仓储抽象接口。
 * 业务层只依赖本接口；当前由 SQLite 实现，未来更换数据库时新增实现即可。
 * 所有写操作由实现层负责维护 updated_at。
 */

export interface ImageFilter {
  providerConfigId?: number;
  folderId?: number | null;
  folderPath?: string;
  contentHash?: string;
  search?: string;
  limit?: number;
  offset?: number;
  orderBy?: 'uploaded_at' | 'original_size' | 'original_name';
  orderDir?: 'asc' | 'desc';
}

export type CreateImageDTO = Omit<ImageRecord, 'id' | 'created_at' | 'updated_at'>;

export interface CreateFolderDTO {
  provider_config_id: number;
  parent_id: number | null;
  name: string;
  remote_path: string;
}

export interface CreateProviderDTO {
  provider_type: string;
  name: string;
  credentials_encrypted: string;
  settings_json: string;
}

export interface DeletionResidualFilter {
  providerConfigId?: number;
  status?: 'pending' | 'resolved';
  limit?: number;
  offset?: number;
}

export interface CreateDeletionResidualDTO {
  provider_config_id: number;
  image_id: number | null;
  original_name: string;
  original_remote_key: string;
  remote_key: string;
  file_type: DeletionFileType;
  error_message: string;
}

export interface IRepository {
  provider: {
    create(data: CreateProviderDTO): Promise<ProviderConfigRecord>;
    findById(id: number): Promise<ProviderConfigRecord | null>;
    findAll(onlyActive?: boolean): Promise<ProviderConfigRecord[]>;
    update(
      id: number,
      data: Partial<Pick<ProviderConfigRecord, 'name' | 'credentials_encrypted' | 'settings_json' | 'is_active'>>,
    ): Promise<void>;
    delete(id: number): Promise<void>;
  };

  image: {
    create(data: CreateImageDTO): Promise<ImageRecord>;
    findById(id: number): Promise<ImageRecord | null>;
    findByRemoteKey(providerConfigId: number, remoteKey: string): Promise<ImageRecord | null>;
    findByContentHash(providerConfigId: number, contentHash: string): Promise<ImageRecord | null>;
    findAll(filter: ImageFilter): Promise<ImageRecord[]>;
    count(filter: ImageFilter): Promise<number>;
    update(id: number, data: Partial<ImageRecord>): Promise<void>;
    /** 物理删除 */
    purge(id: number): Promise<void>;
  };

  folder: {
    create(data: CreateFolderDTO): Promise<FolderRecord>;
    findById(id: number): Promise<FolderRecord | null>;
    findByPath(providerConfigId: number, remotePath: string): Promise<FolderRecord | null>;
    findByProvider(providerConfigId: number): Promise<FolderRecord[]>;
    upsertByPath(data: CreateFolderDTO): Promise<FolderRecord>;
    updateImageCount(id: number, delta: number): Promise<void>;
    delete(id: number): Promise<void>;
  };

  syncLog: {
    create(data: {
      provider_config_id: number;
      provider_type: string;
      sync_type: 'manual' | 'auto';
    }): Promise<SyncLogRecord>;
    finish(
      id: number,
      result: {
        status: 'completed' | 'failed';
        error_message?: string | null;
        warning_message?: string | null;
        objects_added: number;
        objects_updated: number;
        objects_removed: number;
      },
    ): Promise<void>;
    findRecent(providerConfigId: number, limit: number): Promise<SyncLogRecord[]>;
    /** 启动时把上次进程异常退出残留的 running 记录标记为失败，返回处理条数 */
    markInterrupted(message: string): Promise<number>;
  };

  uploadTask: {
    create(data: { provider_config_id: number; batch_id: string; total_files: number }): Promise<UploadTaskRecord>;
    findByBatchId(batchId: string): Promise<UploadTaskRecord | null>;
    updateStatus(id: number, status: UploadTaskRecord['status'], errorMessage?: string): Promise<void>;
    incrementCounters(id: number, field: 'completed_files' | 'failed_files'): Promise<void>;
    addFile(data: {
      task_id: number;
      local_path: string;
      relative_path: string;
      original_name: string;
    }): Promise<UploadTaskFileRecord>;
    updateFile(
      id: number,
      data: Partial<Pick<UploadTaskFileRecord, 'status' | 'progress' | 'error_message' | 'image_id'>>,
    ): Promise<void>;
    listFiles(taskId: number): Promise<UploadTaskFileRecord[]>;
  };

  user: {
    create(
      username: string,
      passwordHash: string,
      mustChangePassword?: boolean,
    ): Promise<UserRecord>;
    findByUsername(username: string): Promise<UserRecord | null>;
    findById(id: number): Promise<UserRecord | null>;
    count(): Promise<number>;
    updatePassword(id: number, passwordHash: string): Promise<void>;
  };

  deletionResidual: {
    /** 按 (provider_config_id, remote_key) 幂等写入；重复失败时累加尝试次数 */
    upsert(data: CreateDeletionResidualDTO): Promise<DeletionResidualRecord>;
    findById(id: number): Promise<DeletionResidualRecord | null>;
    findAll(filter: DeletionResidualFilter): Promise<DeletionResidualRecord[]>;
    count(filter: DeletionResidualFilter): Promise<number>;
    markResolved(id: number): Promise<void>;
    markFailed(id: number, errorMessage: string): Promise<void>;
  };
}
