import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DeletionService } from '../src/services/DeletionService.js';
import { FolderDeletionService } from '../src/services/FolderDeletionService.js';
import type { ProviderService } from '../src/services/ProviderService.js';
import { FakeProvider, createTestDb, silentLogger, type TestDb } from './helpers.js';

describe('DeletionService removeFolder', () => {
  let ctx: TestDb;
  let provider: FakeProvider;
  let folderService: FolderDeletionService;
  let providerConfigId: number;

  beforeEach(async () => {
    ctx = await createTestDb();
    const record = await ctx.repo.provider.create({
      provider_type: 'github',
      name: 'folder-deletion-test',
      credentials_encrypted: '{}',
      settings_json: '{}',
    });
    providerConfigId = record.id;

    provider = new FakeProvider();
    const providerServiceStub = {
      getRecord: async () => record,
      instantiate: () => provider,
    } as unknown as ProviderService;

    const deletionService = new DeletionService(ctx.repo, providerServiceStub, silentLogger);
    folderService = new FolderDeletionService(ctx.repo, deletionService, silentLogger);
  });

  afterEach(() => {
    ctx.db.close();
  });

  async function createFolder(remotePath: string, parentId: number | null = null) {
    const name = remotePath.slice(remotePath.lastIndexOf('/') + 1);
    return ctx.repo.folder.create({
      provider_config_id: providerConfigId,
      parent_id: parentId,
      name,
      remote_path: remotePath,
    });
  }

  async function createImage(folderId: number, folderPath: string, key: string) {
    return ctx.repo.image.create({
      provider_config_id: providerConfigId,
      folder_id: folderId,
      original_name: key.slice(key.lastIndexOf('/') + 1),
      remote_key: key,
      preview_remote_key: null,
      original_url: `https://cdn.example.com/${key}`,
      preview_url: null,
      original_size: 100,
      preview_size: null,
      content_type: 'image/png',
      width: 64,
      height: 64,
      folder_path: folderPath,
      content_hash: null,
      tags: null,
      uploaded_at: '2026-12-09 00:00:00',
      last_synced_at: null,
      variants_generated: 0,
    });
  }

  it('递归删除文件夹与子文件夹内图片，保留其他文件夹', async () => {
    const a = await createFolder('a');
    const ab = await createFolder('a/b', a.id);
    const c = await createFolder('c');
    const imgA = await createImage(a.id, 'a', 'a/1.png');
    const imgB = await createImage(ab.id, 'a/b', 'a/b/2.png');
    const imgC = await createImage(c.id, 'c', 'c/3.png');

    const result = await folderService.removeFolder(a.id);

    expect(result.deletedFolders).toBe(2);
    expect(result.deletedImages).toBe(2);
    expect(result.failedImages).toHaveLength(0);
    expect(provider.deleted).toEqual(expect.arrayContaining(['a/1.png', 'a/b/2.png']));
    expect(await ctx.repo.image.findById(imgA.id)).toBeNull();
    expect(await ctx.repo.image.findById(imgB.id)).toBeNull();
    expect(await ctx.repo.folder.findById(a.id)).toBeNull();
    expect(await ctx.repo.folder.findById(ab.id)).toBeNull();
    expect(await ctx.repo.image.findById(imgC.id)).not.toBeNull();
    expect(await ctx.repo.folder.findById(c.id)).not.toBeNull();
  });

  it('单张原图删除失败：保留失败图片及其文件夹，其余继续删除', async () => {
    const a = await createFolder('a');
    const ab = await createFolder('a/b', a.id);
    const imgA = await createImage(a.id, 'a', 'a/1.png');
    const imgB = await createImage(ab.id, 'a/b', 'a/b/2.png');
    provider.deleteFailures['a/1.png'] = new Error('permission denied');

    const result = await folderService.removeFolder(a.id);

    expect(result.deletedImages).toBe(1);
    expect(result.failedImages).toEqual([
      { id: imgA.id, name: '1.png', error: expect.stringContaining('原图删除失败') },
    ]);
    expect(await ctx.repo.image.findById(imgA.id)).not.toBeNull();
    expect(await ctx.repo.image.findById(imgB.id)).toBeNull();
    expect(await ctx.repo.folder.findById(a.id)).not.toBeNull();
    expect(await ctx.repo.folder.findById(ab.id)).toBeNull();
  });

  it('文件夹不存在时抛出 404', async () => {
    await expect(folderService.removeFolder(999)).rejects.toMatchObject({ code: 1004 });
  });

  async function waitTask(taskId: string) {
    for (let i = 0; i < 200; i++) {
      const snapshot = folderService.getFolderDeletionTask(taskId);
      if (snapshot.status !== 'running') return snapshot;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error('删除任务未在预期时间内完成');
  }

  it('异步删除任务：创建后可轮询到完成结果', async () => {
    const a = await createFolder('a');
    const ab = await createFolder('a/b', a.id);
    await createImage(a.id, 'a', 'a/1.png');
    await createImage(ab.id, 'a/b', 'a/b/2.png');

    const started = await folderService.startFolderRemoval(a.id);
    expect(started.folderId).toBe(a.id);
    expect(started.totalImages).toBe(2);

    const finished = await waitTask(started.taskId);

    expect(finished.status).toBe('completed');
    expect(finished.processedImages).toBe(2);
    expect(finished.failedCount).toBe(0);
    expect(finished.deletedFolders).toBe(2);
    expect(finished.deletedFiles).toBe(6); // 每张 PNG：原图 + WebP + AVIF
    expect(finished.currentName).toBeNull();
    expect(finished.finishedAt).not.toBeNull();
    expect(await ctx.repo.folder.findById(a.id)).toBeNull();
  });

  it('查询不存在的删除任务返回 404', () => {
    expect(() => folderService.getFolderDeletionTask('missing')).toThrowError(
      expect.objectContaining({ code: 1004 }),
    );
  });
});
