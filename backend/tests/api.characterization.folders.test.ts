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

describe('API 特征：文件夹', () => {
  async function seedFolderTree(): Promise<{
    providerId: number;
    rootId: number;
    childId: number;
  }> {
    const provider = await seedProvider(t.repo);
    const root = await t.repo.folder.create({
      provider_config_id: provider.id,
      parent_id: null,
      name: 'photos',
      remote_path: 'photos',
    });
    const child = await t.repo.folder.create({
      provider_config_id: provider.id,
      parent_id: root.id,
      name: 'sub',
      remote_path: 'photos/sub',
    });
    await t.repo.folder.create({
      provider_config_id: provider.id,
      parent_id: null,
      name: 'docs',
      remote_path: 'docs',
    });
    await t.repo.folder.updateImageCount(root.id, 1);
    await t.repo.folder.updateImageCount(child.id, 2);
    return { providerId: provider.id, rootId: root.id, childId: child.id };
  }

  it('平铺列表返回全部文件夹', async () => {
    const { providerId } = await seedFolderTree();
    const resp = await t.app.inject({
      method: 'GET',
      url: `/api/folders?providerConfigId=${providerId}`,
      headers: t.auth(),
    });
    expect(resp.json().data).toHaveLength(3);
  });

  it('树结构按 parent_id 组装并保留图片计数', async () => {
    const { providerId } = await seedFolderTree();
    const resp = await t.app.inject({
      method: 'GET',
      url: `/api/folders/tree?providerConfigId=${providerId}`,
      headers: t.auth(),
    });
    const tree = resp.json().data;
    expect(tree).toHaveLength(2);
    const photos = tree.find((n: { name: string }) => n.name === 'photos');
    expect(photos.remote_path).toBe('photos');
    expect(photos.image_count).toBe(1);
    expect(photos.children).toHaveLength(1);
    expect(photos.children[0]).toMatchObject({
      name: 'sub',
      remote_path: 'photos/sub',
      image_count: 2,
      children: [],
    });
  });

  it('缺少 providerConfigId 返回 400', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/folders/tree',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(400);
    expect(resp.json().code).toBe(1001);
  });

  it('异步删除文件夹任务可轮询到完成，并清理子树与图片', async () => {
    const { providerId, rootId } = await seedFolderTree();
    await seedImage(t.repo, {
      provider_config_id: providerId,
      folder_id: rootId,
      folder_path: 'photos',
      remote_key: 'photos/a.png',
    });
    await seedImage(t.repo, {
      provider_config_id: providerId,
      folder_id: rootId,
      folder_path: 'photos/sub',
      remote_key: 'photos/sub/b.png',
    });

    const created = await t.app.inject({
      method: 'POST',
      url: `/api/folders/${rootId}/deletion-tasks`,
      headers: t.auth(),
    });
    expect(created.json().message).toBe('删除任务已创建');
    expect(created.json().data).toMatchObject({
      folderId: rootId,
      status: 'running',
      totalImages: 2,
    });

    const task = await waitFolderDeletionTask(
      t.app,
      t.auth(),
      created.json().data.taskId as string,
    );
    expect(task.status).toBe('completed');
    expect(task.processedImages).toBe(2);
    expect(task.deletedFolders).toBeGreaterThanOrEqual(1);
    expect(task.failedCount).toBe(0);

    const folders = await t.app.inject({
      method: 'GET',
      url: `/api/folders?providerConfigId=${providerId}`,
      headers: t.auth(),
    });
    expect(folders.json().data.map((f: { name: string }) => f.name)).toEqual(['docs']);

    const images = await t.app.inject({
      method: 'GET',
      url: `/api/images?providerConfigId=${providerId}`,
      headers: t.auth(),
    });
    expect(images.json().data.total).toBe(0);
  });

  it('删除不存在的文件夹返回 404', async () => {
    const resp = await t.app.inject({
      method: 'POST',
      url: '/api/folders/99999/deletion-tasks',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(404);
    expect(resp.json().code).toBe(1004);
  });

  it('查询不存在的文件夹删除任务返回 404', async () => {
    const resp = await t.app.inject({
      method: 'GET',
      url: '/api/folder-deletion-tasks/not-exists',
      headers: t.auth(),
    });
    expect(resp.statusCode).toBe(404);
    expect(resp.json().code).toBe(1004);
  });
});

