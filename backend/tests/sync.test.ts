import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { SyncService } from '../src/services/SyncService.js';
import type { ProviderService } from '../src/services/ProviderService.js';
import { ErrorCode } from '../src/shared/errors.js';
import type { ListObjectsResult } from '../src/domain/IImageProvider.js';
import {
  FakeProvider,
  createTestDb,
  remoteObject,
  silentLogger,
  type TestDb,
} from './helpers.js';

describe('SyncService', () => {
  let ctx: TestDb;
  let provider: FakeProvider;
  let sync: SyncService;
  let providerConfigId: number;

  beforeEach(async () => {
    ctx = await createTestDb();
    const record = await ctx.repo.provider.create({
      provider_type: 'github',
      name: 'sync-test',
      credentials_encrypted: '{}',
      settings_json: '{}',
    });
    providerConfigId = record.id;

    provider = new FakeProvider();
    const providerServiceStub = {
      getRecord: async () => record,
      instantiate: () => provider,
    } as unknown as ProviderService;
    sync = new SyncService(ctx.repo, providerServiceStub, silentLogger);
  });

  afterEach(() => {
    ctx.db.close();
  });

  it('新增远程图片、跳过预览目录、建立文件夹与预览匹配', async () => {
    provider.objects = [
      remoteObject('a.png', 100),
      remoteObject('_previews/a.webp', 10),
      remoteObject('dir/b.jpg', 200),
      remoteObject('notes.txt', 5),
    ];

    const result = await sync.sync(providerConfigId);

    expect(result).toMatchObject({ status: 'completed', added: 2, updated: 0, removed: 0 });
    const images = await ctx.repo.image.findAll({ providerConfigId, limit: 100 });
    expect(images).toHaveLength(2);

    const a = images.find((i) => i.remote_key === 'a.png')!;
    expect(a.preview_remote_key).toBe('_previews/a.webp');
    expect(a.preview_url).toBe('https://cdn.example.com/_previews/a.webp');

    const b = images.find((i) => i.remote_key === 'dir/b.jpg')!;
    expect(b.folder_path).toBe('dir');
    expect(b.preview_remote_key).toBeNull();
    expect(b.preview_url).toBe('https://cdn.example.com/dir/b.jpg');

    const folders = await ctx.repo.folder.findByProvider(providerConfigId);
    expect(folders.map((f) => f.remote_path)).toEqual(['dir']);
    expect(folders[0]!.image_count).toBe(1);

    const logs = await ctx.repo.syncLog.findRecent(providerConfigId, 10);
    expect(logs[0]).toMatchObject({ status: 'completed', objects_added: 2 });
  });

  it('远程消失直接移除本地记录并递减文件夹计数，远程恢复后重新入库', async () => {
    provider.objects = [remoteObject('dir/a.png', 100)];
    await sync.sync(providerConfigId);

    let images = await ctx.repo.image.findAll({ providerConfigId, limit: 10 });
    let folder = (await ctx.repo.folder.findByProvider(providerConfigId))[0]!;
    expect(images).toHaveLength(1);
    expect(folder.image_count).toBe(1);

    provider.objects = [];
    const removed = await sync.sync(providerConfigId);
    expect(removed.removed).toBe(1);

    images = await ctx.repo.image.findAll({ providerConfigId, limit: 10 });
    folder = (await ctx.repo.folder.findByProvider(providerConfigId))[0]!;
    expect(images).toHaveLength(0);
    expect(folder.image_count).toBe(0);

    provider.objects = [remoteObject('dir/a.png', 100)];
    const restored = await sync.sync(providerConfigId);
    expect(restored.added).toBe(1);

    images = await ctx.repo.image.findAll({ providerConfigId, limit: 10 });
    folder = (await ctx.repo.folder.findByProvider(providerConfigId))[0]!;
    expect(images).toHaveLength(1);
    expect(folder.image_count).toBe(1);
  });

  it('跳过原图生成变体，不把 WebP/AVIF 当作独立图片', async () => {
    provider.objects = [
      remoteObject('photo.jpg', 100),
      remoteObject('photo.webp', 80),
      remoteObject('photo.avif', 60),
      remoteObject('_previews/photo.webp', 20),
      remoteObject('_previews/photo.avif', 15),
    ];

    const result = await sync.sync(providerConfigId);

    expect(result.added).toBe(1);
    const images = await ctx.repo.image.findAll({ providerConfigId, limit: 10 });
    expect(images.map((i) => i.remote_key)).toEqual(['photo.jpg']);
  });

  it('只有 WebP/AVIF 时保留 WebP，跳过 AVIF 变体', async () => {
    provider.objects = [remoteObject('photo.webp', 80), remoteObject('photo.avif', 60)];

    const result = await sync.sync(providerConfigId);

    expect(result.added).toBe(1);
    const images = await ctx.repo.image.findAll({ providerConfigId, limit: 10 });
    expect(images.map((i) => i.remote_key)).toEqual(['photo.webp']);
  });

  it('跳过待清理的删除残留，不重新导入为新图片', async () => {
    await ctx.repo.deletionResidual.upsert({
      provider_config_id: providerConfigId,
      image_id: 1,
      original_name: 'a.png',
      original_remote_key: 'dir/a.png',
      remote_key: 'legacy/orphan.avif',
      file_type: 'original_variant_avif',
      error_message: 'HTTP 500',
    });
    provider.objects = [remoteObject('dir/a.png', 100), remoteObject('legacy/orphan.avif', 80)];

    const result = await sync.sync(providerConfigId);

    expect(result.added).toBe(1);
    const images = await ctx.repo.image.findAll({ providerConfigId, limit: 10 });
    expect(images.map((i) => i.remote_key)).toEqual(['dir/a.png']);
  });

  it('同步时自动对齐失效链接，无需单独的强制刷新', async () => {
    const now = '2026-12-08 00:00:00';
    await ctx.repo.image.create({
      provider_config_id: providerConfigId,
      folder_id: null,
      original_name: 'a.png',
      remote_key: 'dir/a.png',
      preview_remote_key: 'dir/_previews/a.webp',
      original_url: 'https://old.example.com/dir/a.png',
      preview_url: 'https://old.example.com/dir/_previews/a.webp',
      original_size: 100,
      preview_size: 10,
      content_type: 'image/png',
      width: 10,
      height: 10,
      folder_path: 'dir',
      content_hash: null,
      tags: null,
      uploaded_at: now,
      last_synced_at: now,
      variants_generated: 0,
    });
    provider.objects = [
      remoteObject('dir/a.png', 100),
      remoteObject('dir/_previews/a.webp', 10),
    ];
    provider.originalBase = 'https://new.example.com';
    provider.previewBase = 'https://new.example.com';

    const result = await sync.sync(providerConfigId);

    expect(result.updated).toBe(1);
    const image = (await ctx.repo.image.findAll({ providerConfigId, limit: 10 }))[0]!;
    expect(image.original_url).toBe('https://new.example.com/dir/a.png');
    expect(image.preview_url).toBe('https://new.example.com/dir/_previews/a.webp');
  });

  it('远程数量骤降时跳过移除本地记录并返回警告', async () => {
    const now = '2026-12-08 00:00:00';
    for (let i = 0; i < 20; i++) {
      await ctx.repo.image.create({
        provider_config_id: providerConfigId,
        folder_id: null,
        original_name: `p${i}.png`,
        remote_key: `p${i}.png`,
        preview_remote_key: null,
        original_url: `https://cdn.example.com/p${i}.png`,
        preview_url: null,
        original_size: 100,
        preview_size: null,
        content_type: 'image/png',
        width: 10,
        height: 10,
        folder_path: '',
        content_hash: `hash-${i}`,
        tags: null,
        uploaded_at: now,
        last_synced_at: now,
        variants_generated: 0,
      });
    }
    provider.objects = [];

    const result = await sync.sync(providerConfigId);

    expect(result.removed).toBe(0);
    expect(result.warning).toContain('跳过移除');
    expect(await ctx.repo.image.findAll({ providerConfigId, limit: 100 })).toHaveLength(20);
    const logs = await ctx.repo.syncLog.findRecent(providerConfigId, 10);
    expect(logs[0]!.warning_message).toContain('跳过移除');
  });

  it('远程列表不完整时跳过移除本地记录', async () => {
    provider.objects = [remoteObject('keep.png', 100)];
    await sync.sync(providerConfigId);

    provider.listIncomplete = true;
    provider.objects = [];
    const result = await sync.sync(providerConfigId);

    expect(result.removed).toBe(0);
    expect(result.warning).toContain('不完整');
    expect(await ctx.repo.image.findAll({ providerConfigId, limit: 10 })).toHaveLength(1);
  });

  it('同一图床并发同步时第二次返回 SYNC_IN_PROGRESS', async () => {
    let resolveList!: (value: ListObjectsResult) => void;
    const pending = new Promise<ListObjectsResult>((resolve) => {
      resolveList = resolve;
    });
    provider.listObjects = () => pending;

    const first = sync.sync(providerConfigId);
    await new Promise((r) => setTimeout(r, 20));

    await expect(sync.sync(providerConfigId)).rejects.toMatchObject({
      code: ErrorCode.SYNC_IN_PROGRESS,
    });

    resolveList({ objects: [] });
    await expect(first).resolves.toMatchObject({ status: 'completed' });
  });

  it('远程列表失败写入 failed 日志，并释放并发锁', async () => {
    provider.listError = new Error('network down');
    const result = await sync.sync(providerConfigId);

    expect(result.status).toBe('failed');
    expect(result.error).toContain('network down');
    const logs = await ctx.repo.syncLog.findRecent(providerConfigId, 10);
    expect(logs[0]).toMatchObject({ status: 'failed' });
    expect(logs[0]!.error_message).toContain('network down');

    provider.listError = null;
    provider.objects = [];
    await expect(sync.sync(providerConfigId)).resolves.toMatchObject({ status: 'completed' });
  });
});

describe('syncLog.markInterrupted', () => {
  it('启动时把残留 running 记录标记为失败，已完成记录不受影响', async () => {
    const ctx = await createTestDb();
    const record = await ctx.repo.provider.create({
      provider_type: 'cloudflare_r2',
      name: 'interrupt-test',
      credentials_encrypted: '{}',
      settings_json: '{}',
    });
    const running = await ctx.repo.syncLog.create({
      provider_config_id: record.id,
      provider_type: 'cloudflare_r2',
      sync_type: 'manual',
    });
    const done = await ctx.repo.syncLog.create({
      provider_config_id: record.id,
      provider_type: 'cloudflare_r2',
      sync_type: 'manual',
    });
    await ctx.repo.syncLog.finish(done.id, {
      status: 'completed',
      objects_added: 1,
      objects_updated: 0,
      objects_removed: 0,
    });

    const count = await ctx.repo.syncLog.markInterrupted('同步未完成（后端进程中断）');

    expect(count).toBe(1);
    const logs = await ctx.repo.syncLog.findRecent(record.id, 10);
    const interrupted = logs.find((l) => l.id === running.id)!;
    expect(interrupted.status).toBe('failed');
    expect(interrupted.error_message).toContain('进程中断');
    expect(interrupted.completed_at).toBeTruthy();
    expect(logs.find((l) => l.id === done.id)!.status).toBe('completed');
    ctx.db.close();
  });
});
