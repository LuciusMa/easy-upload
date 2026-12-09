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

describe('API 特征：用量统计', () => {
  it('按图床汇总图片数量与体积，并支持单图床过滤', async () => {
    const p1 = await seedProvider(t.repo, { name: '图床一' });
    const p2 = await seedProvider(t.repo, { name: '图床二' });
    await seedImage(t.repo, {
      provider_config_id: p1.id,
      original_name: 'a.png',
      remote_key: 'a.png',
      original_size: 1000,
      preview_size: 100,
    });
    await seedImage(t.repo, {
      provider_config_id: p1.id,
      original_name: 'b.png',
      remote_key: 'b.png',
      original_size: 2000,
      preview_size: 200,
    });
    await seedImage(t.repo, {
      provider_config_id: p2.id,
      original_name: 'c.png',
      remote_key: 'c.png',
      original_size: 500,
      preview_size: null,
    });

    const all = await t.app.inject({
      method: 'GET',
      url: '/api/stats/overview',
      headers: t.auth(),
    });
    expect(all.json().data).toMatchObject({
      totalImages: 3,
      totalSize: 3500,
      totalPreviewSize: 300,
    });
    const byProvider = all.json().data.byProvider as {
      providerConfigId: number;
      count: number;
      size: number;
    }[];
    expect(byProvider.find((p) => p.providerConfigId === p1.id)).toEqual({
      providerConfigId: p1.id,
      count: 2,
      size: 3000,
    });
    expect(byProvider.find((p) => p.providerConfigId === p2.id)).toEqual({
      providerConfigId: p2.id,
      count: 1,
      size: 500,
    });

    const filtered = await t.app.inject({
      method: 'GET',
      url: `/api/stats/overview?providerConfigId=${p2.id}`,
      headers: t.auth(),
    });
    expect(filtered.json().data).toMatchObject({
      totalImages: 1,
      totalSize: 500,
      totalPreviewSize: 0,
    });
    expect(filtered.json().data.byProvider).toHaveLength(1);
  });
});

