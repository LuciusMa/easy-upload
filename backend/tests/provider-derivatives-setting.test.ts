import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiTestApp, type ApiTestApp } from './support/api.js';

/**
 * 图床配置的派生文件开关（settings.generateDerivatives）。
 * 创建与更新都必须原样保留该字段，不能被 Zod schema 静默丢弃。
 */
let t: ApiTestApp;

beforeEach(async () => {
  t = await createApiTestApp();
});

afterEach(async () => {
  await t.close();
});

const githubBody = {
  provider_type: 'github' as const,
  name: '我的 GitHub 图床',
  credentials: { token: 'ghp_test_token' },
  settings: { owner: 'owner', repo: 'images' },
};

describe('图床派生文件开关', () => {
  it('创建时保留 generateDerivatives=false', async () => {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: {
        ...githubBody,
        settings: { ...githubBody.settings, generateDerivatives: false },
      },
    });

    expect(resp.statusCode).toBe(200);
    expect(resp.json().data.settings.generateDerivatives).toBe(false);
  });

  it('更新时可以把开关改为 false', async () => {
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: githubBody,
    });
    const id = created.json().data.id;

    const resp = await t.app.inject({
      method: 'PUT',
      url: `/api/providers/${id}`,
      headers: t.auth(),
      payload: {
        name: githubBody.name,
        settings: {
          owner: 'owner',
          repo: 'images',
          branch: 'main',
          cdnType: 'jsdelivr',
          generateDerivatives: false,
        },
      },
    });

    expect(resp.statusCode).toBe(200);
    expect(resp.json().data.settings.generateDerivatives).toBe(false);
  });
});
