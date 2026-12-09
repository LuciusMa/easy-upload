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
  TEST_ADMIN_PASSWORD,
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

describe('API 特征：认证', () => {
  it('初始化前 status 返回 initialized=false', async () => {
    const fresh = await createApiTestApp({ initialize: false });
    try {
      const resp = await fresh.app.inject({ method: 'GET', url: '/api/auth/status' });
      expect(resp.statusCode).toBe(200);
      expect(resp.json().data).toEqual({
        authEnabled: true,
        initialized: false,
        deployMode: 'server',
      });
    } finally {
      await fresh.close();
    }
  });

  it('初始化后 status 返回 initialized=true', async () => {
    const resp = await t.app.inject({ method: 'GET', url: '/api/auth/status' });
    expect(resp.json().data.initialized).toBe(true);
  });

  it('重复初始化返回 409', async () => {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/auth/initialize',
      payload: { username: 'other', password: 'admin1234' },
    });
    expect(resp.statusCode).toBe(409);
    expect(resp.json().code).toBe(2005);
  });

  it('初始化密码过短返回 400', async () => {
    const fresh = await createApiTestApp({ initialize: false });
    try {
      const resp = await fresh.app.inject({
        method: 'POST',
        url: '/api/auth/initialize',
        payload: { username: 'admin', password: 'short' },
      });
      expect(resp.statusCode).toBe(400);
      expect(resp.json().code).toBe(1001);
    } finally {
      await fresh.close();
    }
  });

  it('缺少凭证访问受保护接口返回 401', async () => {
    const resp = await t.app.inject({ method: 'GET', url: '/api/providers' });
    expect(resp.statusCode).toBe(401);
    expect(resp.json()).toEqual({ code: 2004, data: null, message: '缺少登录凭证' });
  });

  it('非法 token 返回 401 与 token 无效错误码', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/providers',
      headers: { authorization: 'Bearer not-a-token' },
    });
    expect(resp.statusCode).toBe(401);
    expect(resp.json().code).toBe(2003);
  });

  it('登录失败返回 401 与统一凭证错误码', async () => {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'wrong-password' },
    });
    expect(resp.statusCode).toBe(401);
    expect(resp.json()).toMatchObject({ code: 2001, message: '用户名或密码错误' });
  });

  it('GET /api/auth/me 返回当前登录用户名', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: t.auth(),
    });
    expect(resp.json().data).toEqual({ username: 'admin', mustChangePassword: false });
  });

  it('使用初始密码登录后强制修改密码，改密后恢复正常访问', async () => {
    const fresh = await createApiTestApp({ initialize: false });
    try {
      const init = await fresh.app.inject({
        method: 'POST',
        url: '/api/auth/initialize',
        payload: { username: 'admin', password: 'admin1234' },
      });
      expect(init.statusCode).toBe(200);

      const login = await fresh.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'admin', password: 'admin1234' },
      });
      expect(login.json().data.mustChangePassword).toBe(true);
      const token = login.json().data.token as string;

      const blocked = await fresh.app.inject({
        method: 'GET',
        url: '/api/providers',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(blocked.statusCode).toBe(403);
      expect(blocked.json().code).toBe(2007);

      const changed = await fresh.app.inject({
        method: 'POST',
        url: '/api/auth/change-password',
        headers: { authorization: `Bearer ${token}` },
        payload: { oldPassword: 'admin1234', newPassword: 'newpass1234' },
      });
      expect(changed.statusCode).toBe(200);
      const newToken = changed.json().data.token as string;
      expect(newToken).toBeTruthy();

      const allowed = await fresh.app.inject({
        method: 'GET',
        url: '/api/providers',
        headers: { authorization: `Bearer ${newToken}` },
      });
      expect(allowed.statusCode).toBe(200);
      expect(allowed.json().code).toBe(0);
    } finally {
      await fresh.close();
    }
  });

  it('修改密码：原密码错误 401，成功后新密码可登录、旧密码失效', async () => {
    const wrong = await t.app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: t.auth(),
      payload: { oldPassword: 'not-right', newPassword: 'newpass1234' },
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().code).toBe(2001);

    const changed = await t.app.inject({
      method: 'POST',
      url: '/api/auth/change-password',
      headers: t.auth(),
      payload: { oldPassword: TEST_ADMIN_PASSWORD, newPassword: 'newpass1234' },
    });
    expect(changed.statusCode).toBe(200);
    expect(changed.json().message).toBe('密码已修改');

    const newLogin = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'newpass1234' },
    });
    expect(newLogin.statusCode).toBe(200);

    const oldLogin = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: TEST_ADMIN_PASSWORD },
    });
    expect(oldLogin.statusCode).toBe(401);
  });

  it('桌面模式关闭认证后可直接访问受保护接口', async () => {
    const desktop = await createApiTestApp({
      authEnabled: false,
      deployMode: 'desktop',
      initialize: false,
    });
    try {
      const resp = await desktop.app.inject({ method: 'GET', url: '/api/providers' });
      expect(resp.statusCode).toBe(200);
      expect(resp.json().code).toBe(0);
      const status = await desktop.app.inject({ method: 'GET', url: '/api/auth/status' });
      expect(status.json().data).toEqual({
        authEnabled: false,
        initialized: true,
        deployMode: 'desktop',
      });
    } finally {
      await desktop.close();
    }
  });
});

