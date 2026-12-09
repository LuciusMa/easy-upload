import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createTestDb, type TestDb } from './helpers.js';
import { FolderService } from '../src/services/FolderService.js';
import { StatsService } from '../src/services/StatsService.js';
import { ProgressTracker } from '../src/services/ProgressTracker.js';
import type { ProviderConfigRecord } from '../src/domain/entities.js';

/**
 * 特征测试：锁定 FolderService / StatsService / ProgressTracker 当前可观察行为。
 * 这些模块没有外部依赖，适合作为重构时的细粒度安全网。
 */

let t: TestDb;
let provider: ProviderConfigRecord;
let otherProvider: ProviderConfigRecord;

beforeEach(async () => {
  t = await createTestDb();
  provider = await t.repo.provider.create({
    provider_type: 'github',
    name: 'p1',
    credentials_encrypted: 'x',
    settings_json: '{}',
  });
  otherProvider = await t.repo.provider.create({
    provider_type: 'github',
    name: 'p2',
    credentials_encrypted: 'x',
    settings_json: '{}',
  });
});

afterEach(async () => {
  await t.conn.close();
});

async function addImage(
  providerConfigId: number,
  remoteKey: string,
  overrides: { original_size?: number; preview_size?: number | null; folder_id?: number | null } = {},
): Promise<void> {
  await t.repo.image.create({
    provider_config_id: providerConfigId,
    folder_id: overrides.folder_id ?? null,
    original_name: remoteKey.split('/').pop() ?? remoteKey,
    remote_key: remoteKey,
    preview_remote_key: null,
    original_url: `https://cdn.example.com/${remoteKey}`,
    preview_url: null,
    original_size: overrides.original_size ?? 100,
    preview_size: overrides.preview_size === undefined ? null : overrides.preview_size,
    content_type: 'image/png',
    width: null,
    height: null,
    folder_path: '',
    content_hash: null,
    tags: null,
    uploaded_at: '2026-01-01 00:00:00',
    last_synced_at: null,
    variants_generated: 0,
  });
}

describe('FolderService 特征', () => {
  it('tree 按 parent_id 组装父子层级，并保留计数与路径', async () => {
    const service = new FolderService(t.repo);
    const root = await t.repo.folder.create({
      provider_config_id: provider.id,
      parent_id: null,
      name: 'photos',
      remote_path: 'photos',
    });
    const child = await t.repo.folder.create({
      provider_config_id: provider.id,
      parent_id: root.id,
      name: '2026',
      remote_path: 'photos/2026',
    });
    await t.repo.folder.create({
      provider_config_id: provider.id,
      parent_id: null,
      name: 'docs',
      remote_path: 'docs',
    });
    await t.repo.folder.updateImageCount(root.id, 3);
    await t.repo.folder.updateImageCount(child.id, 1);

    const tree = await service.tree(provider.id);
    expect(tree).toHaveLength(2);
    const photos = tree.find((n) => n.name === 'photos')!;
    expect(photos).toMatchObject({
      id: root.id,
      remote_path: 'photos',
      image_count: 3,
      children: [
        {
          id: child.id,
          name: '2026',
          remote_path: 'photos/2026',
          image_count: 1,
          children: [],
        },
      ],
    });
  });

  it('只有指定图床的文件夹会出现在树里', async () => {
    const service = new FolderService(t.repo);
    await t.repo.folder.create({
      provider_config_id: provider.id,
      parent_id: null,
      name: 'a',
      remote_path: 'a',
    });
    await t.repo.folder.create({
      provider_config_id: otherProvider.id,
      parent_id: null,
      name: 'b',
      remote_path: 'b',
    });

    expect((await service.tree(provider.id)).map((n) => n.name)).toEqual(['a']);
    expect((await service.list(provider.id)).map((n) => n.name)).toEqual(['a']);
  });

  it('parent_id 指向不存在的文件夹时降级为根节点', async () => {
    const service = new FolderService(t.repo);
    // 关闭外键约束后写入悬空 parent_id，模拟历史脏数据
    t.db.pragma('foreign_keys = OFF');
    t.db
      .prepare(
        'INSERT INTO folders (provider_config_id, parent_id, name, remote_path, image_count, created_at, updated_at) VALUES (?, ?, ?, ?, 0, ?, ?)',
      )
      .run(provider.id, 9999, 'orphan', 'orphan', '2026-01-01 00:00:00', '2026-01-01 00:00:00');
    t.db.pragma('foreign_keys = ON');

    const tree = await service.tree(provider.id);
    expect(tree).toHaveLength(1);
    expect(tree[0]).toMatchObject({ name: 'orphan', children: [] });
  });
});

describe('StatsService 特征', () => {
  it('空库返回 0 与空分组', async () => {
    const service = new StatsService(t.repo);
    expect(await service.overview()).toEqual({
      totalImages: 0,
      totalSize: 0,
      totalPreviewSize: 0,
      byProvider: [],
    });
  });

  it('不带图床过滤时统计全库并按图床分组合计', async () => {
    const service = new StatsService(t.repo);
    await addImage(provider.id, 'a.png', { original_size: 1000, preview_size: 100 });
    await addImage(provider.id, 'b.png', { original_size: 2000, preview_size: null });
    await addImage(otherProvider.id, 'c.png', { original_size: 500, preview_size: 50 });

    const result = await service.overview();
    expect(result.totalImages).toBe(3);
    expect(result.totalSize).toBe(3500);
    expect(result.totalPreviewSize).toBe(150);
    expect(result.byProvider).toHaveLength(2);
    const p1 = result.byProvider.find((p) => p.providerConfigId === provider.id)!;
    const p2 = result.byProvider.find((p) => p.providerConfigId === otherProvider.id)!;
    expect(p1).toEqual({ providerConfigId: provider.id, count: 2, size: 3000 });
    expect(p2).toEqual({ providerConfigId: otherProvider.id, count: 1, size: 500 });
  });

  it('传入图床 id 时只统计该图床', async () => {
    const service = new StatsService(t.repo);
    await addImage(provider.id, 'a.png', { original_size: 1000, preview_size: 100 });
    await addImage(otherProvider.id, 'c.png', { original_size: 500, preview_size: 50 });

    const result = await service.overview(provider.id);
    expect(result.totalImages).toBe(1);
    expect(result.totalSize).toBe(1000);
    expect(result.totalPreviewSize).toBe(100);
    expect(result.byProvider).toEqual([
      { providerConfigId: provider.id, count: 1, size: 1000 },
    ]);
  });

  it('图片数量超过单页上限时仍能全量统计', async () => {
    const service = new StatsService(t.repo);
    for (let i = 0; i < 120; i++) {
      await addImage(provider.id, `img-${i}.png`, { original_size: 1 });
    }
    const result = await service.overview(provider.id);
    expect(result.totalImages).toBe(120);
    expect(result.totalSize).toBe(120);
  });
});

describe('ProgressTracker 特征', () => {
  it('订阅后可收到该批次事件，取消订阅后不再收到', async () => {
    const tracker = new ProgressTracker();
    const received: unknown[] = [];
    const unsubscribe = tracker.subscribe('batch-1', (e) => received.push(e));

    tracker.emit('batch-1', { batchId: 'batch-1', status: 'running', totalFiles: 1, completedFiles: 0, failedFiles: 0 });
    expect(received).toHaveLength(1);

    unsubscribe();
    tracker.emit('batch-1', { batchId: 'batch-1', status: 'completed', totalFiles: 1, completedFiles: 1, failedFiles: 0 });
    expect(received).toHaveLength(1);
  });

  it('事件只投递给对应批次', () => {
    const tracker = new ProgressTracker();
    const a: unknown[] = [];
    const b: unknown[] = [];
    tracker.subscribe('a', (e) => a.push(e));
    tracker.subscribe('b', (e) => b.push(e));

    tracker.emit('a', { batchId: 'a', status: 'running', totalFiles: 2, completedFiles: 0, failedFiles: 0 });
    expect(a).toHaveLength(1);
    expect(b).toHaveLength(0);
  });

  it('单个订阅者抛错不影响其他订阅者', () => {
    const tracker = new ProgressTracker();
    const received: unknown[] = [];
    tracker.subscribe('batch', () => {
      throw new Error('boom');
    });
    tracker.subscribe('batch', (e) => received.push(e));

    expect(() =>
      tracker.emit('batch', {
        batchId: 'batch',
        status: 'completed',
        totalFiles: 1,
        completedFiles: 1,
        failedFiles: 0,
      }),
    ).not.toThrow();
    expect(received).toHaveLength(1);
  });

  it('无订阅者时发送事件是空操作', () => {
    const tracker = new ProgressTracker();
    expect(() =>
      tracker.emit('nobody', {
        batchId: 'nobody',
        status: 'running',
        totalFiles: 0,
        completedFiles: 0,
        failedFiles: 0,
      }),
    ).not.toThrow();
  });
});
