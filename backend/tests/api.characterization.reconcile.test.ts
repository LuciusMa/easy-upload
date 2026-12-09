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

describe('API 特征：对账', () => {
  it('全库对账返回差异分类与作用域', async () => {
    const provider = await seedProvider(t.repo);
    t.fake.objects = [remoteObject('foreign.png', 100)];

    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/reconcile',
      headers: t.auth(),
      payload: { providerConfigId: provider.id },
    });
    expect(resp.statusCode).toBe(200);
    const report = resp.json().data;
    expect(report).toMatchObject({
      providerConfigId: provider.id,
      scope: 'all',
      folderPath: null,
      scannedObjects: 1,
      assetCount: 0,
    });
    expect(report.counts.foreign_original).toBe(1);
    expect(report.scopes).toHaveLength(1);
    expect(report.scopes[0].folderPath).toBe('');
  });

  it('指定 folderPath 时按文件夹作用域对账', async () => {
    const provider = await seedProvider(t.repo);
    t.fake.objects = [remoteObject('pics/a.png', 100)];

    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/reconcile',
      headers: t.auth(),
      payload: { providerConfigId: provider.id, folderPath: 'pics' },
    });
    expect(resp.json().data).toMatchObject({
      scope: 'folder',
      folderPath: 'pics',
      scannedObjects: 1,
    });
  });

  it('对账不存在的图床返回 404', async () => {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/reconcile',
      headers: t.auth(),
      payload: { providerConfigId: 99999 },
    });
    expect(resp.statusCode).toBe(404);
    expect(resp.json().code).toBe(1004);
  });
});

