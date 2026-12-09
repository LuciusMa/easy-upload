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

describe('API 特征：图片列表与修复入口', () => {
  it('图片列表默认分页并按上传时间倒序', async () => {
    const provider = await seedProvider(t.repo);
    await seedImage(t.repo, {
      provider_config_id: provider.id,
      original_name: 'old.png',
      remote_key: 'old.png',
      uploaded_at: '2026-01-01 00:00:00',
    });
    await seedImage(t.repo, {
      provider_config_id: provider.id,
      original_name: 'mid.png',
      remote_key: 'mid.png',
      uploaded_at: '2026-01-02 00:00:00',
    });
    await seedImage(t.repo, {
      provider_config_id: provider.id,
      original_name: 'new.png',
      remote_key: 'new.png',
      uploaded_at: '2026-01-03 00:00:00',
    });

    const first = await t.app.inject({
      method: 'GET',
      url: `/api/images?providerConfigId=${provider.id}&page=1&pageSize=2`,
      headers: t.auth(),
    });
    expect(first.json().data).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    expect(first.json().data.items.map((i: { original_name: string }) => i.original_name)).toEqual([
      'new.png',
      'mid.png',
    ]);

    const second = await t.app.inject({
      method: 'GET',
      url: `/api/images?providerConfigId=${provider.id}&page=2&pageSize=2`,
      headers: t.auth(),
    });
    expect(second.json().data.items).toHaveLength(1);
    expect(second.json().data.items[0].original_name).toBe('old.png');
  });

  it('search 同时匹配文件名和远程 key', async () => {
    const provider = await seedProvider(t.repo);
    await seedImage(t.repo, {
      provider_config_id: provider.id,
      original_name: 'cat.png',
      remote_key: 'animals/cat.png',
    });
    await seedImage(t.repo, {
      provider_config_id: provider.id,
      original_name: 'dog.png',
      remote_key: 'animals/dog.png',
    });

    const resp = await t.app.inject({
      method: 'GET',
      url: `/api/images?providerConfigId=${provider.id}&search=cat`,
      headers: t.auth(),
    });
    expect(resp.json().data.total).toBe(1);
    expect(resp.json().data.items[0].original_name).toBe('cat.png');
  });

  it('folderPath 精确过滤', async () => {
    const provider = await seedProvider(t.repo);
    await seedImage(t.repo, {
      provider_config_id: provider.id,
      original_name: 'a.png',
      remote_key: 'album/a.png',
      folder_path: 'album',
    });
    await seedImage(t.repo, {
      provider_config_id: provider.id,
      original_name: 'b.png',
      remote_key: 'b.png',
      folder_path: '',
    });

    const resp = await t.app.inject({
      method: 'GET',
      url: `/api/images?providerConfigId=${provider.id}&folderPath=album`,
      headers: t.auth(),
    });
    expect(resp.json().data.total).toBe(1);
    expect(resp.json().data.items[0].original_name).toBe('a.png');
  });

  it('图片详情不存在返回 404', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/images/99999',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(404);
    expect(resp.json().code).toBe(1004);
  });

  it('修复统计只读本地索引，缺预览与缺变体分别计数', async () => {
    const provider = await seedProvider(t.repo);
    await seedImage(t.repo, {
      provider_config_id: provider.id,
      remote_key: 'a.png',
      preview_remote_key: null,
      variant_details: '[]',
    });

    const resp = await t.app.inject({
      method: 'GET',
      url: `/api/images/repair-summary?providerConfigId=${provider.id}`,
      headers: t.auth(),
    });
    expect(resp.json().data).toEqual({
      total: 1,
      missingPreview: 1,
      missingVariants: 1,
    });
  });

  it('修复任务未选择任何项时返回 400', async () => {
    const provider = await seedProvider(t.repo);
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/images/repair-tasks',
      headers: t.auth(),
      payload: { providerConfigId: provider.id, preview: false, variants: false },
    });
    expect(resp.statusCode).toBe(400);
    expect(resp.json().message).toContain('至少选择一项修复内容');
  });

  it('查询不存在的修复任务返回 404', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/images/repair-tasks/not-exists',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(404);
    expect(resp.json().code).toBe(1004);
  });
});

