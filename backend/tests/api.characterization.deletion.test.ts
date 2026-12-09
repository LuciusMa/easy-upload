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

describe('API 特征：图片删除与残留', () => {
  const variantDetails = JSON.stringify([
    {
      role: 'original',
      format: 'webp',
      key: '_derived/original/a.png.webp',
      status: 'done',
    },
    {
      role: 'preview',
      format: 'webp',
      key: '_derived/preview/a.png.webp',
      status: 'done',
    },
    {
      role: 'preview',
      format: 'avif',
      key: '_derived/preview/a.png.avif',
      status: 'done',
    },
  ]);

  it('删除图片会物理删除原图与全部已生成派生文件', async () => {
    const provider = await seedProvider(t.repo);
    const image = await seedImage(t.repo, {
      provider_config_id: provider.id,
      remote_key: 'a.png',
      original_name: 'a.png',
      variant_details: variantDetails,
    });

    const resp = await t.app.inject({
      method: 'DELETE',
      url: `/api/images/${image.id}`,
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(200);
    expect(resp.json()).toMatchObject({
      code: 0,
      message: '已删除',
      data: { deleted: true, deletedFiles: 4, residuals: [] },
    });
    expect(t.fake.deleted.sort()).toEqual(
      [
        'a.png',
        '_derived/original/a.png.webp',
        '_derived/preview/a.png.webp',
        '_derived/preview/a.png.avif',
      ].sort(),
    );

    const detail = await t.app.inject({
      method: 'GET',
      url: `/api/images/${image.id}`,
      headers: t.auth(),
    });
    expect(detail.statusCode).toBe(404);
  });

  it('原图删除失败时返回 502 并保留图片记录', async () => {
    const provider = await seedProvider(t.repo);
    const image = await seedImage(t.repo, {
      provider_config_id: provider.id,
      remote_key: 'a.png',
      original_name: 'a.png',
      variant_details: '[]',
    });
    t.fake.deleteFailures['a.png'] = new Error('remote denied');

    const resp = await t.app.inject({
      method: 'DELETE',
      url: `/api/images/${image.id}`,
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(502);
    expect(resp.json().code).toBe(3004);
    expect(resp.json().message).toContain('原图删除失败');

    const detail = await t.app.inject({
      method: 'GET',
      url: `/api/images/${image.id}`,
      headers: t.auth(),
    });
    expect(detail.statusCode).toBe(200);
  });

  it('派生文件删除失败时记录残留，并可通过重试标记 resolved', async () => {
    const provider = await seedProvider(t.repo);
    const image = await seedImage(t.repo, {
      provider_config_id: provider.id,
      remote_key: 'a.png',
      original_name: 'a.png',
      variant_details: variantDetails,
    });
    t.fake.deleteFailures['_derived/original/a.png.webp'] = new Error('network');

    const resp = await t.app.inject({
      method: 'DELETE',
      url: `/api/images/${image.id}`,
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(200);
    expect(resp.json().data.deleted).toBe(true);
    expect(resp.json().message).toContain('1 个文件残留待清理');
    expect(resp.json().data.residuals).toHaveLength(1);

    const pending = await t.app.inject({
      method: 'GET',
      url: `/api/deletion-residuals?providerConfigId=${provider.id}`,
      headers: t.auth(),
    });
    expect(pending.json().data.total).toBe(1);
    const residualId = pending.json().data.items[0].id as number;

    delete t.fake.deleteFailures['_derived/original/a.png.webp'];
    const retry = await t.app.inject({
      method: 'POST',
      url: '/api/deletion-residuals/retry',
      headers: t.auth(),
      payload: { providerConfigId: provider.id, ids: [residualId] },
    });
    expect(retry.json().data).toEqual([
      { id: residualId, remoteKey: '_derived/original/a.png.webp', status: 'resolved' },
    ]);

    const after = await t.app.inject({
      method: 'GET',
      url: `/api/deletion-residuals?providerConfigId=${provider.id}`,
      headers: t.auth(),
    });
    expect(after.json().data.total).toBe(0);
  });

  it('删除不存在的图片返回 404', async () => {
    const resp = await t.app.inject({
      method: 'DELETE',
      url: '/api/images/99999',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(404);
    expect(resp.json().code).toBe(1004);
  });
});

