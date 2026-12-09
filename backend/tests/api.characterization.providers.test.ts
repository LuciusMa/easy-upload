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

describe('API 特征：图床配置', () => {
  it('创建图床返回安全视图，不回显凭证并补齐默认设置', async () => {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: githubProviderBody,
    });
    expect(resp.statusCode).toBe(200);
    const { code, message, data } = resp.json();
    expect(code).toBe(0);
    expect(message).toBe('图床配置已创建');
    expect(data).toMatchObject({
      provider_type: 'github',
      name: '我的 GitHub 图床',
      is_active: true,
      settings: {
        owner: 'owner',
        repo: 'images',
        branch: 'main',
        cdnType: 'jsdelivr',
      },
    });
    expect(data.credentials).toBeUndefined();
    expect(data.credentials_encrypted).toBeUndefined();
    expect(typeof data.id).toBe('number');
  });

  it('列表与详情都不回显凭证', async () => {
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: githubProviderBody,
    });
    const id = created.json().data.id;

    const list = await t.app.inject({
      method: 'GET',
      url: '/api/providers',
      headers: t.auth(),
    });
    expect(list.json().data).toHaveLength(1);
    expect(list.json().data[0].credentials).toBeUndefined();

    const detail = await t.app.inject({
      method: 'GET',
      url: `/api/providers/${id}`,
      headers: t.auth(),
    });
    expect(detail.json().data.id).toBe(id);
    expect(detail.json().data.credentials).toBeUndefined();
  });

  it('仅更新名称时保留原有设置', async () => {
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: githubProviderBody,
    });
    const id = created.json().data.id;

    const updated = await t.app.inject({
      method: 'PUT',
      url: `/api/providers/${id}`,
      headers: t.auth(),
      payload: { name: '改名后的图床' },
    });
    expect(updated.json().message).toBe('图床配置已更新');
    expect(updated.json().data.name).toBe('改名后的图床');
    expect(updated.json().data.settings).toEqual(created.json().data.settings);
  });

  it('更新 is_active 后列表仍返回该配置', async () => {
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: githubProviderBody,
    });
    const id = created.json().data.id;

    const updated = await t.app.inject({
      method: 'PUT',
      url: `/api/providers/${id}`,
      headers: t.auth(),
      payload: { is_active: false },
    });
    expect(updated.json().data.is_active).toBe(false);

    const list = await t.app.inject({
      method: 'GET',
      url: '/api/providers',
      headers: t.auth(),
    });
    expect(list.json().data).toHaveLength(1);
    expect(list.json().data[0].is_active).toBe(false);
  });

  it('删除图床后详情返回 404', async () => {
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: githubProviderBody,
    });
    const id = created.json().data.id;

    const removed = await t.app.inject({
      method: 'DELETE',
      url: `/api/providers/${id}`,
      headers: t.auth(),
    });
    expect(removed.json()).toMatchObject({ code: 0, message: '图床配置已删除' });

    const detail = await t.app.inject({
      method: 'GET',
      url: `/api/providers/${id}`,
      headers: t.auth(),
    });
    expect(detail.statusCode).toBe(404);
    expect(detail.json().code).toBe(1004);
  });

  it('不支持的图床类型返回 400', async () => {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: {
        provider_type: 'unknown',
        name: 'x',
        credentials: {},
        settings: {},
      },
    });
    expect(resp.statusCode).toBe(400);
    expect(resp.json().code).toBe(1001);
  });

  it('云图床创建后保留 bucket 设置', async () => {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: {
        provider_type: 'cloudflare_r2',
        name: 'R2',
        credentials: {
          accessKeyId: 'ak',
          secretAccessKey: 'sk',
          accountId: 'account',
        },
        settings: { bucket: 'my-bucket' },
      },
    });
    expect(resp.json().data.provider_type).toBe('cloudflare_r2');
    expect(resp.json().data.settings.bucket).toBe('my-bucket');
    expect(resp.json().data.credentials).toBeUndefined();
  });

  it('测试连接走统一响应包', async () => {
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: githubProviderBody,
    });
    const id = created.json().data.id;

    const resp = await t.app.inject({
      method: 'POST',
      url: `/api/providers/${id}/test`,
      headers: t.auth(),
    });
    expect(resp.json()).toEqual({
      code: 0,
      data: { ok: true, message: '连接成功' },
      message: 'ok',
    });
  });
});

