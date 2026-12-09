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

describe('API 特征：上传', () => {
  async function createProvider(): Promise<number> {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/providers',
      headers: t.auth(),
      payload: githubProviderBody,
    });
    return resp.json().data.id as number;
  }

  it('缺少 providerConfigId 时返回 400', async () => {
    const png = await sharp({
      create: { width: 10, height: 10, channels: 3, background: '#ff0000' },
    })
      .png()
      .toBuffer();
    const { payload, contentType } = multipartPayload(
      { manifest: JSON.stringify([{ relativePath: 'a.png' }]) },
      [{ relativePath: 'a.png', contentType: 'image/png', data: png }],
    );

    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: { ...t.auth(), 'content-type': contentType },
      payload,
    });
    expect(resp.statusCode).toBe(400);
    expect(resp.json()).toMatchObject({
      code: 1001,
      message: '缺少有效的 providerConfigId',
    });
  });

  it('没有受支持的图片文件时返回 400', async () => {
    const providerId = await createProvider();
    const { payload, contentType } = multipartPayload(
      {
        providerConfigId: String(providerId),
        manifest: JSON.stringify([{ relativePath: 'note.txt' }]),
      },
      [{ relativePath: 'note.txt', contentType: 'text/plain', data: Buffer.from('hello') }],
    );

    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: { ...t.auth(), 'content-type': contentType },
      payload,
    });
    expect(resp.statusCode).toBe(400);
    expect(resp.json()).toMatchObject({ code: 1001, message: '没有有效的图片文件' });
  });

  it('完整上传：落库、生成派生文件、再次上传命中秒传', async () => {
    const providerId = await createProvider();
    const png = await sharp({
      create: { width: 120, height: 80, channels: 3, background: '#00ff00' },
    })
      .png()
      .toBuffer();

    const first = multipartPayload(
      {
        providerConfigId: String(providerId),
        manifest: JSON.stringify([{ relativePath: 'album/photo 1.png' }]),
      },
      [{ relativePath: 'album/photo 1.png', contentType: 'image/png', data: png }],
    );
    const start = await t.app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: { ...t.auth(), 'content-type': first.contentType },
      payload: first.payload,
    });
    expect(start.statusCode).toBe(200);
    expect(start.json().data.totalFiles).toBe(1);

    const batchId = start.json().data.batchId as string;
    const finished = await waitUploadTask(t.app, t.auth(), batchId);
    expect(finished.task).toMatchObject({
      status: 'completed',
      total_files: 1,
      completed_files: 1,
      failed_files: 0,
    });
    expect(finished.files).toHaveLength(1);
    expect(finished.files[0]).toMatchObject({ status: 'done', progress: 100 });
    expect(typeof finished.files[0].image_id).toBe('number');

    // 原图 + 原图 webp/avif + 预览 webp/avif 均已上传
    expect(t.fake.uploaded.length).toBeGreaterThanOrEqual(3);
    expect(t.fake.uploaded.map((u) => u.remoteKey)).toContain('album/photo-1.png');

    const images = await t.app.inject({
      method: 'GET',
      url: `/api/images?providerConfigId=${providerId}`,
      headers: t.auth(),
    });
    expect(images.json().data.total).toBe(1);
    expect(images.json().data.items[0]).toMatchObject({
      remote_key: 'album/photo-1.png',
      folder_path: 'album',
    });

    // 相同内容再传一次：命中秒传，不产生新记录
    const second = multipartPayload(
      {
        providerConfigId: String(providerId),
        manifest: JSON.stringify([{ relativePath: 'album/photo 1.png' }]),
      },
      [{ relativePath: 'album/photo 1.png', contentType: 'image/png', data: png }],
    );
    const dedupStart = await t.app.inject({
      method: 'POST',
      url: '/api/uploads',
      headers: { ...t.auth(), 'content-type': second.contentType },
      payload: second.payload,
    });
    const dedup = await waitUploadTask(t.app, t.auth(), dedupStart.json().data.batchId as string);
    expect(dedup.files[0]).toMatchObject({ status: 'dedup_hit', progress: 100 });

    const after = await t.app.inject({
      method: 'GET',
      url: `/api/images?providerConfigId=${providerId}`,
      headers: t.auth(),
    });
    expect(after.json().data.total).toBe(1);
  });

  it('查询不存在的上传任务返回 null', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/uploads/not-exists',
      headers: t.auth(),
    });
    expect(resp.json()).toEqual({ code: 0, data: null, message: '任务不存在' });
  });
});

