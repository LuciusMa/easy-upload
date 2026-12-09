import { describe, it, expect, beforeEach, vi } from 'vitest';

/**
 * 特征测试：锁定前端 API 层与后端之间的接口契约。
 * 任何 URL、HTTP 方法、查询参数或请求体字段的变化都会在这里显式暴露。
 */

const mocks = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  put: vi.fn(),
  del: vi.fn(),
}));

vi.mock('./client', () => ({
  get: mocks.get,
  post: mocks.post,
  put: mocks.put,
  del: mocks.del,
  UPLOAD_REQUEST_TIMEOUT_MS: 300_000,
}));

import {
  authApi,
  providerApi,
  uploadApi,
  imageApi,
  residualApi,
  folderApi,
  reconcileApi,
  syncApi,
} from './index';

describe('authApi 契约', () => {
  beforeEach(() => resetMocks());

  it('status / initialize / login / me / changePassword', async () => {
    await authApi.status();
    expect(mocks.get).toHaveBeenCalledWith('/api/auth/status');

    await authApi.initialize('admin', 'password123');
    expect(mocks.post).toHaveBeenCalledWith('/api/auth/initialize', {
      username: 'admin',
      password: 'password123',
    });

    await authApi.login('admin', 'password123');
    expect(mocks.post).toHaveBeenCalledWith('/api/auth/login', {
      username: 'admin',
      password: 'password123',
    });

    await authApi.me();
    expect(mocks.get).toHaveBeenCalledWith('/api/auth/me');

    await authApi.changePassword('oldpass123', 'newpass123');
    expect(mocks.post).toHaveBeenCalledWith('/api/auth/change-password', {
      oldPassword: 'oldpass123',
      newPassword: 'newpass123',
    });
  });
});

describe('providerApi 契约', () => {
  beforeEach(() => resetMocks());

  it('CRUD 与连接测试的路径与方法', async () => {
    const input = {
      provider_type: 'github' as const,
      name: 'GitHub',
      credentials: { token: 't' },
      settings: { owner: 'o', repo: 'r' },
    };
    await providerApi.list();
    expect(mocks.get).toHaveBeenCalledWith('/api/providers');

    await providerApi.create(input);
    expect(mocks.post).toHaveBeenCalledWith('/api/providers', input);

    await providerApi.update(7, { name: '新名字' });
    expect(mocks.put).toHaveBeenCalledWith('/api/providers/7', { name: '新名字' });

    await providerApi.remove(7);
    expect(mocks.del).toHaveBeenCalledWith('/api/providers/7');

    await providerApi.test(7);
    expect(mocks.post).toHaveBeenCalledWith('/api/providers/7/test');
  });
});

describe('uploadApi 契约', () => {
  beforeEach(() => resetMocks());

  it('start 使用 multipart 配置并换算上传百分比', async () => {
    const form = new FormData();
    const onProgress = vi.fn();
    await uploadApi.start(form, onProgress);

    expect(mocks.post).toHaveBeenCalledTimes(1);
    const [url, body, config] = mocks.post.mock.calls[0]!;
    expect(url).toBe('/api/uploads');
    expect(body).toBe(form);
    expect(config.headers).toEqual({ 'Content-Type': 'multipart/form-data' });
    expect(config.timeout).toBe(300_000);
    config.onUploadProgress({ loaded: 25, total: 100 });
    expect(onProgress).toHaveBeenCalledWith(25);
  });

  it('start 未传进度回调时不设置 onUploadProgress', async () => {
    await uploadApi.start(new FormData());
    const config = mocks.post.mock.calls[0]![2];
    expect(config.onUploadProgress).toBeUndefined();
  });

  it('status 对 batchId 做 URL 编码', async () => {
    await uploadApi.status('batch/a b');
    expect(mocks.get).toHaveBeenCalledWith('/api/uploads/batch%2Fa%20b');
  });
});

describe('imageApi 契约', () => {
  beforeEach(() => resetMocks());

  it('列表通过 params 传查询条件，删除使用 DELETE', async () => {
    const query = { providerConfigId: 1, folderPath: 'album', page: 2, pageSize: 10 };
    await imageApi.list(query);
    expect(mocks.get).toHaveBeenCalledWith('/api/images', { params: query });

    await imageApi.remove(3);
    expect(mocks.del).toHaveBeenCalledWith('/api/images/3');
  });

  it('修复统计、启动任务与轮询任务的路径', async () => {
    await imageApi.repairSummary(5);
    expect(mocks.get).toHaveBeenCalledWith('/api/images/repair-summary', {
      params: { providerConfigId: 5 },
    });

    await imageApi.startRepair(5, { preview: true, variants: false, force: true });
    expect(mocks.post).toHaveBeenCalledWith('/api/images/repair-tasks', {
      providerConfigId: 5,
      preview: true,
      variants: false,
      force: true,
    });

    await imageApi.repairTask('task/a');
    expect(mocks.get).toHaveBeenCalledWith('/api/images/repair-tasks/task%2Fa');
  });
});

describe('residualApi 契约', () => {
  beforeEach(() => resetMocks());

  it('列表透传查询，重试仅在 ids 非空时携带', async () => {
    await residualApi.list({ providerConfigId: 1, status: 'pending', page: 1 });
    expect(mocks.get).toHaveBeenCalledWith('/api/deletion-residuals', {
      params: { providerConfigId: 1, status: 'pending', page: 1 },
    });

    await residualApi.retry(1);
    expect(mocks.post).toHaveBeenCalledWith('/api/deletion-residuals/retry', {
      providerConfigId: 1,
    });

    await residualApi.retry(1, []);
    expect(mocks.post).toHaveBeenLastCalledWith('/api/deletion-residuals/retry', {
      providerConfigId: 1,
    });

    await residualApi.retry(1, [4, 5]);
    expect(mocks.post).toHaveBeenLastCalledWith('/api/deletion-residuals/retry', {
      providerConfigId: 1,
      ids: [4, 5],
    });
  });
});

describe('folderApi 契约', () => {
  beforeEach(() => resetMocks());

  it('树查询、启动删除任务与任务轮询', async () => {
    await folderApi.tree(2);
    expect(mocks.get).toHaveBeenCalledWith('/api/folders/tree', {
      params: { providerConfigId: 2 },
    });

    await folderApi.startDeletion(9);
    expect(mocks.post).toHaveBeenCalledWith('/api/folders/9/deletion-tasks');

    await folderApi.deletionTask('task id');
    expect(mocks.get).toHaveBeenCalledWith('/api/folder-deletion-tasks/task%20id');
  });
});

describe('reconcileApi 契约', () => {
  beforeEach(() => resetMocks());

  it('folderPath 不传与显式空串含义不同', async () => {
    await reconcileApi.run(1);
    expect(mocks.post).toHaveBeenCalledWith('/api/reconcile', { providerConfigId: 1 });

    await reconcileApi.run(1, '');
    expect(mocks.post).toHaveBeenLastCalledWith('/api/reconcile', {
      providerConfigId: 1,
      folderPath: '',
    });

    await reconcileApi.adoptLegacy(1, 'album');
    expect(mocks.post).toHaveBeenLastCalledWith('/api/reconcile/adopt-legacy', {
      providerConfigId: 1,
      folderPath: 'album',
    });
  });
});

describe('syncApi 契约', () => {
  beforeEach(() => resetMocks());

  it('同步与日志路径', async () => {
    await syncApi.sync(6);
    expect(mocks.post).toHaveBeenCalledWith('/api/sync/6');

    await syncApi.logs(6);
    expect(mocks.get).toHaveBeenCalledWith('/api/sync/6/logs');
  });
});

function resetMocks(): void {
  for (const fn of [mocks.get, mocks.post, mocks.put, mocks.del]) {
    fn.mockReset();
    fn.mockResolvedValue(undefined);
  }
}
