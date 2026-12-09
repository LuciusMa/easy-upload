import type { AxiosProgressEvent } from 'axios';
import { del, get, post, put, UPLOAD_REQUEST_TIMEOUT_MS } from './client';
import type {
  AdoptLegacyResult,
  AuthStatus,
  DeleteImageResult,
  DeletionResidualListResult,
  FolderDeletionTask,
  FolderTreeNode,
  ImageListResult,
  LoginResult,
  MeResult,
  ProviderSafeView,
  ReconcileReport,
  RepairOptions,
  RepairSummary,
  RepairTask,
  ResidualRetryResult,
  SyncLogRecord,
  SyncResult,
  TestResult,
  UploadStartResult,
  UploadTaskStatusResult,
} from './types';

export const authApi = {
  status: () => get<AuthStatus>('/api/auth/status'),
  initialize: (username: string, password: string) =>
    post<null>('/api/auth/initialize', { username, password }),
  login: (username: string, password: string) =>
    post<LoginResult>('/api/auth/login', { username, password }),
  me: () => get<MeResult>('/api/auth/me'),
  changePassword: (oldPassword: string, newPassword: string) =>
    post<{ token: string }>('/api/auth/change-password', { oldPassword, newPassword }),
};

export interface CreateProviderInput {
  provider_type: 'github' | 'cloudflare_r2';
  name: string;
  credentials: Record<string, unknown>;
  settings: Record<string, unknown>;
}

export interface UpdateProviderInput {
  name?: string;
  credentials?: Record<string, unknown>;
  settings?: Record<string, unknown>;
  is_active?: boolean;
}

export const providerApi = {
  list: () => get<ProviderSafeView[]>('/api/providers'),
  create: (input: CreateProviderInput) => post<ProviderSafeView>('/api/providers', input),
  update: (id: number, input: UpdateProviderInput) =>
    put<ProviderSafeView>(`/api/providers/${id}`, input),
  remove: (id: number) => del<null>(`/api/providers/${id}`),
  test: (id: number) => post<TestResult>(`/api/providers/${id}/test`),
};

export const uploadApi = {
  start: (formData: FormData, onUploadProgress?: (percent: number) => void) =>
    post<UploadStartResult>('/api/uploads', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: UPLOAD_REQUEST_TIMEOUT_MS,
      ...(onUploadProgress
        ? {
            onUploadProgress: (e: AxiosProgressEvent) => {
              if (e.total) onUploadProgress(Math.round((e.loaded / e.total) * 100));
            },
          }
        : {}),
    }),
  status: (batchId: string) =>
    get<UploadTaskStatusResult | null>(`/api/uploads/${encodeURIComponent(batchId)}`),
};

export interface ImageListQuery {
  providerConfigId: number;
  folderId?: number;
  folderPath?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export const imageApi = {
  list: (query: ImageListQuery) => get<ImageListResult>('/api/images', { params: query }),
  remove: (id: number) => del<DeleteImageResult>(`/api/images/${id}`),
  /** 修复前统计缺失的预览图与变体数量 */
  repairSummary: (providerConfigId: number) =>
    get<RepairSummary>('/api/images/repair-summary', { params: { providerConfigId } }),
  /** 启动派生文件修复异步任务 */
  startRepair: (providerConfigId: number, options: RepairOptions) =>
    post<RepairTask>('/api/images/repair-tasks', { providerConfigId, ...options }),
  /** 轮询修复任务进度 */
  repairTask: (taskId: string) =>
    get<RepairTask>(`/api/images/repair-tasks/${encodeURIComponent(taskId)}`),
};

export interface ResidualListQuery {
  providerConfigId: number;
  status?: 'pending' | 'resolved';
  page?: number;
  pageSize?: number;
}

export const residualApi = {
  list: (query: ResidualListQuery) =>
    get<DeletionResidualListResult>('/api/deletion-residuals', { params: query }),
  retry: (providerConfigId: number, ids?: number[]) =>
    post<ResidualRetryResult[]>('/api/deletion-residuals/retry', {
      providerConfigId,
      ...(ids && ids.length > 0 ? { ids } : {}),
    }),
};

export const folderApi = {
  tree: (providerConfigId: number) =>
    get<FolderTreeNode[]>('/api/folders/tree', { params: { providerConfigId } }),
  /** 创建异步删除任务，立即返回任务快照 */
  startDeletion: (id: number) =>
    post<FolderDeletionTask>(`/api/folders/${id}/deletion-tasks`),
  /** 轮询删除任务进度 */
  deletionTask: (taskId: string) =>
    get<FolderDeletionTask>(`/api/folder-deletion-tasks/${encodeURIComponent(taskId)}`),
};

export const reconcileApi = {
  /** folderPath 不传表示全库对账；传空串表示只在 bucket 根作用域对账 */
  run: (providerConfigId: number, folderPath?: string) =>
    post<ReconcileReport>('/api/reconcile', {
      providerConfigId,
      ...(folderPath !== undefined ? { folderPath } : {}),
    }),
  /** 采纳历史派生对象：把远端仍存在的旧变种写回变种明细 */
  adoptLegacy: (providerConfigId: number, folderPath?: string) =>
    post<AdoptLegacyResult>('/api/reconcile/adopt-legacy', {
      providerConfigId,
      ...(folderPath !== undefined ? { folderPath } : {}),
    }),
};

export const syncApi = {
  sync: (providerConfigId: number) => post<SyncResult>(`/api/sync/${providerConfigId}`),
  logs: (providerConfigId: number) => get<SyncLogRecord[]>(`/api/sync/${providerConfigId}/logs`),
};
