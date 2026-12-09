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

describe('API 特征：响应包与兜底', () => {
  it('GET /health 返回统一响应包', async () => {
    const resp = await t.app.inject({ method: 'GET', url: '/health' });
    expect(resp.statusCode).toBe(200);
    const body = resp.json();
    expect(body).toMatchObject({ code: 0, message: 'ok' });
    expect(body.data.status).toBe('ok');
    expect(typeof body.data.time).toBe('string');
  });

  it('未知路由在已登录时返回 404 统一错误', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/not-exists',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(404);
    expect(resp.json()).toEqual({ code: 1004, data: null, message: '接口不存在' });
  });

  it('未知路由在未登录时先被认证钩子拦截', async () => {
    const resp = await t.app.inject({ method: 'GET', url: '/api/not-exists' });
    expect(resp.statusCode).toBe(401);
    expect(resp.json()).toEqual({ code: 2004, data: null, message: '缺少登录凭证' });
  });

  it('查询参数非法时返回 400 与参数校验错误码', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/images?providerConfigId=abc',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(400);
    const body = resp.json();
    expect(body.code).toBe(1001);
    expect(body.message).toContain('参数校验失败');
  });

  it('pageSize 超出上限时返回 400', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/images?providerConfigId=1&pageSize=500',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(400);
    expect(resp.json().code).toBe(1001);
  });
});

