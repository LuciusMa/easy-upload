import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import sharp from 'sharp';
import { remoteObject } from './helpers.js';
import {
  createApiTestApp,
  seedImage,
  seedProvider,
  multipartPayload,
  waitUploadTask,
  waitFolderDeletionTask,
  type ApiTestApp,
} from './support/api.js';

/**
 * API 级特征测试（Characterization Tests）。
 *
 * 目的：在重构前锁定当前对外可观察的行为——HTTP 状态码、统一响应包、
 * 参数校验口径、分页/过滤语义、鉴权边界与关键业务副作用。
 * 这些断言只描述「现在是什么」，不代表「应该是什么」；重构后行为若变化，必须显式修改本文件。
 */

let t: ApiTestApp;

beforeEach(async () => {
  t = await createApiTestApp();
});

afterEach(async () => {
  await t.close();
});

const githubProviderBody = {
  provider_type: 'github' as const,
  name: '我的 GitHub 图床',
  credentials: { token: 'ghp_test_token' },
  settings: { owner: 'owner', repo: 'images' },
};

describe('API 特征：同步', () => {
  it('远程新增图片写入本地索引并生成文件夹', async () => {
    const provider = await seedProvider(t.repo);
    t.fake.objects = [remoteObject('pics/a.png', 1234)];

    const resp = await t.app.inject({
      method: 'POST',
      url: `/api/sync/${provider.id}`,
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(200);
    expect(resp.json().message).toBe('同步完成');
    expect(resp.json().data).toMatchObject({
      status: 'completed',
      added: 1,
      updated: 0,
      removed: 0,
    });
    expect(resp.json().data.warning).toBeUndefined();

    const images = await t.app.inject({
      method: 'GET',
      url: `/api/images?providerConfigId=${provider.id}`,
      headers: t.auth(),
    });
    expect(images.json().data.total).toBe(1);
    expect(images.json().data.items[0]).toMatchObject({
      remote_key: 'pics/a.png',
      original_size: 1234,
      folder_path: 'pics',
    });

    const folders = await t.app.inject({
      method: 'GET',
      url: `/api/folders?providerConfigId=${provider.id}`,
      headers: t.auth(),
    });
    expect(folders.json().data.map((f: { name: string }) => f.name)).toContain('pics');

    const logs = await t.app.inject({
      method: 'GET',
      url: `/api/sync/${provider.id}/logs`,
      headers: t.auth(),
    });
    expect(logs.json().data[0]).toMatchObject({
      status: 'completed',
      objects_added: 1,
    });
  });

  it('远程列表失败时返回 failed 结果而不是 HTTP 错误', async () => {
    const provider = await seedProvider(t.repo);
    t.fake.listError = new Error('network down');

    const resp = await t.app.inject({
      method: 'POST',
      url: `/api/sync/${provider.id}`,
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(200);
    expect(resp.json().message).toBe('同步失败');
    expect(resp.json().data).toMatchObject({ status: 'failed', error: 'network down' });

    const logs = await t.app.inject({
      method: 'GET',
      url: `/api/sync/${provider.id}/logs`,
      headers: t.auth(),
    });
    expect(logs.json().data[0].status).toBe('failed');
  });

  it('远程数量骤降时跳过移除并返回警告', async () => {
    const provider = await seedProvider(t.repo);
    for (let i = 0; i < 10; i++) {
      await seedImage(t.repo, {
        provider_config_id: provider.id,
        original_name: `img-${i}.png`,
        remote_key: `img-${i}.png`,
      });
    }
    t.fake.objects = [];

    const resp = await t.app.inject({
      method: 'POST',
      url: `/api/sync/${provider.id}`,
      headers: t.auth(),
    });
    expect(resp.json().message).toBe('同步完成（已跳过移除本地记录）');
    expect(resp.json().data.removed).toBe(0);
    expect(resp.json().data.warning).toContain('已跳过移除本地记录');

    const images = await t.app.inject({
      method: 'GET',
      url: `/api/images?providerConfigId=${provider.id}`,
      headers: t.auth(),
    });
    expect(images.json().data.total).toBe(10);
  });

  it('同步不存在的图床返回 404', async () => {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/sync/99999',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(404);
    expect(resp.json().code).toBe(1004);
  });
});

