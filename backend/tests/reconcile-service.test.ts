import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { ReconcileService } from '../src/services/ReconcileService.js';
import { parseVariantDetails } from '../src/domain/variants.js';
import type { ProviderService } from '../src/services/ProviderService.js';
import type { CreateImageDTO } from '../src/domain/IRepository.js';
import { createTestDb, FakeProvider, remoteObject, silentLogger, type TestDb } from './helpers.js';

function imageDto(overrides: Partial<CreateImageDTO> = {}): CreateImageDTO {
  return {
    provider_config_id: 1,
    folder_id: null,
    original_name: 'a.png',
    remote_key: 'test/a.png',
    preview_remote_key: null,
    original_url: 'https://cdn.example.com/test/a.png',
    preview_url: null,
    original_size: 100,
    preview_size: null,
    content_type: 'image/png',
    width: 64,
    height: 64,
    folder_path: 'test',
    content_hash: null,
    tags: null,
    uploaded_at: '2026-12-09 00:00:00',
    last_synced_at: null,
    variants_generated: 0,
    variant_details: '[]',
    ...overrides,
  };
}

describe('ReconcileService', () => {
  let ctx: TestDb;
  let provider: FakeProvider;
  let service: ReconcileService;

  let providerId = 1;

  beforeEach(async () => {
    ctx = await createTestDb();
    const cfg = await ctx.repo.provider.create({
      provider_type: 'github',
      name: 'reconcile-test',
      credentials_encrypted: '{}',
      settings_json: '{}',
    });
    providerId = cfg.id;
    provider = new FakeProvider();
    const stub = {
      getRecord: async () => cfg,
      instantiate: () => provider,
    } as unknown as ProviderService;
    service = new ReconcileService(ctx.repo, stub, silentLogger);
  });

  afterEach(async () => {
    await ctx.conn.close();
  });

  it('文件夹作用域只统计该前缀，且 test 不匹配 test2', async () => {
    await ctx.repo.image.create(imageDto({ remote_key: 'test/a.png', folder_path: 'test' }));
    provider.objects = [
      remoteObject('test/a.png', 100),
      remoteObject('test2/b.png', 100),
    ];

    const report = await service.run(providerId, 'test');
    expect(report.scope).toBe('folder');
    expect(report.folderPath).toBe('test');
    expect(report.assetCount).toBe(1);
    expect(report.scannedObjects).toBe(1);
    // test2 的对象不应被算作外来原图
    expect(report.counts.foreign_original).toBe(0);
    expect(report.counts.missing).toBe(0);
  });

  it('根目录资产的 _previews 对象归入根作用域，不报孤儿', async () => {
    await ctx.repo.image.create(
      imageDto({
        remote_key: 'root.png',
        original_name: 'root.png',
        folder_path: '',
        preview_remote_key: '_previews/root.webp',
        original_url: 'https://cdn.example.com/root.png',
        preview_url: 'https://cdn.example.com/_previews/root.webp',
      }),
    );
    provider.objects = [
      remoteObject('root.png', 100),
      remoteObject('_previews/root.webp', 10),
      remoteObject('_previews/root.avif', 10),
    ];

    const report = await service.run(providerId);
    expect(report.scopes.map((s) => s.folderPath)).toEqual(['']);
    expect(report.counts.orphan).toBe(0);
    expect(report.counts.legacy_variant).toBe(2);
  });

  it('非图片对象不纳入对账差异', async () => {
    await ctx.repo.image.create(imageDto({ remote_key: 'test/a.png', folder_path: 'test' }));
    provider.objects = [
      remoteObject('test/a.png', 100),
      remoteObject('test/报价单.xlsx', 1024),
      remoteObject('test/说明.html', 2048),
    ];

    const report = await service.run(providerId, 'test');
    expect(report.scannedObjects).toBe(1);
    expect(report.counts.foreign_original).toBe(0);
  });

  it('文件夹作用域带尾斜杠时与不带等价', async () => {
    provider.objects = [remoteObject('test/a.png', 100)];
    await ctx.repo.image.create(imageDto({ remote_key: 'test/a.png', folder_path: 'test' }));

    const report = await service.run(providerId, 'test/');
    expect(report.folderPath).toBe('test');
    expect(report.counts).toEqual({
      missing: 0,
      orphan: 0,
      foreign_original: 0,
      size_mismatch: 0,
      legacy_variant: 0,
    });
  });

  it('全库对账按顶层目录分组，并覆盖根目录与未知顶层目录', async () => {
    await ctx.repo.image.create(imageDto({ remote_key: 'test/a.png', folder_path: 'test' }));
    await ctx.repo.image.create(
      imageDto({
        remote_key: 'root.png',
        original_name: 'root.png',
        folder_path: '',
        original_url: 'https://cdn.example.com/root.png',
      }),
    );
    provider.objects = [
      remoteObject('test/a.png', 100),
      remoteObject('root.png', 100),
      remoteObject('unknown/c.png', 100),
    ];

    const report = await service.run(providerId);
    expect(report.scope).toBe('all');
    expect(report.scopes.map((s) => s.folderPath)).toEqual(['', 'test', 'unknown']);

    const unknown = report.scopes.find((s) => s.folderPath === 'unknown');
    expect(unknown?.items).toHaveLength(1);
    expect(unknown?.items[0]?.kind).toBe('foreign_original');

    // 根目录资产被纳入根作用域，不会因为「不在文件夹内」而失管
    const root = report.scopes.find((s) => s.folderPath === '');
    expect(root?.items).toEqual([]);
  });

  it('同一图床并发对账被拒绝', async () => {
    provider.objects = [];
    const first = service.run(providerId);
    await expect(service.run(providerId)).rejects.toThrow('已有对账任务');
    await first;
  });

  it('采纳历史派生后写入明细，再次对账不再报 legacy', async () => {
    const asset = await ctx.repo.image.create(imageDto());
    provider.objects = [
      remoteObject('test/a.png', 100),
      remoteObject('test/a.webp', 20),
      remoteObject('test/a.avif', 15),
    ];

    const result = await service.adoptLegacy(providerId, 'test');
    expect(result).toMatchObject({
      providerConfigId: providerId,
      folderPath: 'test',
      adoptedAssets: 1,
      adoptedVariants: 2,
      skipped: 0,
    });

    const updated = await ctx.repo.image.findById(asset.id);
    const details = parseVariantDetails(updated?.variant_details);
    expect(details.map((d) => `${d.role}/${d.format}:${d.key}`).sort()).toEqual([
      'original/avif:test/a.avif',
      'original/webp:test/a.webp',
    ]);
    expect(details.every((d) => d.status === 'done' && d.bytes !== undefined)).toBe(true);
    expect(details.find((d) => d.format === 'webp')?.url).toBe(
      'https://cdn.example.com/test/a.webp',
    );
    expect(updated?.variants_generated).toBe(2);
    // 未涉及预览，预览字段保持原样
    expect(updated?.preview_remote_key).toBeNull();

    const report = await service.run(providerId, 'test');
    expect(report.counts).toEqual({
      missing: 0,
      orphan: 0,
      foreign_original: 0,
      size_mismatch: 0,
      legacy_variant: 0,
    });
  });

  it('采纳预览对象时同时对齐 preview_remote_key 与 preview_url', async () => {
    const asset = await ctx.repo.image.create(
      imageDto({
        preview_remote_key: 'test/_previews/a.webp',
        preview_url: null,
      }),
    );
    provider.objects = [
      remoteObject('test/a.png', 100),
      remoteObject('test/_previews/a.webp', 10),
      remoteObject('test/_previews/a.avif', 8),
    ];

    const result = await service.adoptLegacy(providerId, 'test');
    expect(result.adoptedVariants).toBe(2);

    const updated = await ctx.repo.image.findById(asset.id);
    expect(updated?.preview_remote_key).toBe('test/_previews/a.webp');
    expect(updated?.preview_url).toBe('https://cdn.example.com/test/_previews/a.webp');
    expect(updated?.preview_size).toBe(10);

    const details = parseVariantDetails(updated?.variant_details);
    expect(details.map((d) => `${d.role}/${d.format}`).sort()).toEqual([
      'preview/avif',
      'preview/webp',
    ]);
  });

  it('重复采纳是幂等的，第二次不再写入', async () => {
    await ctx.repo.image.create(imageDto());
    provider.objects = [
      remoteObject('test/a.png', 100),
      remoteObject('test/a.webp', 20),
    ];

    const first = await service.adoptLegacy(providerId, 'test');
    expect(first.adoptedVariants).toBe(1);

    const second = await service.adoptLegacy(providerId, 'test');
    expect(second).toEqual({
      providerConfigId: providerId,
      folderPath: 'test',
      adoptedAssets: 0,
      adoptedVariants: 0,
      skipped: 0,
    });
  });
});
