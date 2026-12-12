import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { DeletionService } from '../src/services/DeletionService.js';
import { ResidualService } from '../src/services/ResidualService.js';
import { collectDeleteTargets } from '../src/domain/deletion.js';
import type { ProviderService } from '../src/services/ProviderService.js';
import type { CreateImageDTO } from '../src/domain/IRepository.js';
import type { ImageRecord } from '../src/domain/entities.js';
import { FakeProvider, createTestDb, silentLogger, type TestDb } from './helpers.js';

function makeImage(overrides: Partial<ImageRecord> = {}): ImageRecord {
  return {
    id: 1,
    provider_config_id: 1,
    folder_id: null,
    original_name: 'a.png',
    remote_key: 'dir/a.png',
    preview_remote_key: 'dir/_previews/a.webp',
    original_url: 'https://cdn.example.com/dir/a.png',
    preview_url: 'https://cdn.example.com/dir/_previews/a.webp',
    original_size: 100,
    preview_size: 10,
    content_type: 'image/png',
    width: 64,
    height: 64,
    folder_path: 'dir',
    content_hash: null,
    tags: null,
    uploaded_at: '2026-12-09 00:00:00',
    last_synced_at: null,
    variants_generated: 1,
    created_at: '2026-12-09 00:00:00',
    updated_at: '2026-12-09 00:00:00',
    ...overrides,
  };
}

describe('collectDeleteTargets', () => {
  it('PNG：原图 + WebP/AVIF + 预览 + 预览 AVIF', () => {
    expect(collectDeleteTargets(makeImage())).toEqual([
      { remoteKey: 'dir/a.png', fileType: 'original' },
      { remoteKey: 'dir/a.webp', fileType: 'original_variant_webp' },
      { remoteKey: 'dir/a.avif', fileType: 'original_variant_avif' },
      { remoteKey: 'dir/_previews/a.webp', fileType: 'preview' },
      { remoteKey: 'dir/_previews/a.avif', fileType: 'preview_variant_avif' },
    ]);
  });

  it('原图已是 WebP：不重复删除 WebP 变体', () => {
    const targets = collectDeleteTargets(
      makeImage({ remote_key: 'dir/a.webp', content_type: 'image/webp' }),
    ).map((t) => t.remoteKey);
    expect(targets).toEqual([
      'dir/a.webp',
      'dir/a.avif',
      'dir/_previews/a.webp',
      'dir/_previews/a.avif',
    ]);
  });

  it('原图已是 AVIF：不删除原图级 WebP/AVIF 变体', () => {
    const targets = collectDeleteTargets(
      makeImage({ remote_key: 'dir/a.avif', content_type: 'image/avif' }),
    ).map((t) => t.remoteKey);
    expect(targets).toEqual([
      'dir/a.avif',
      'dir/_previews/a.webp',
      'dir/_previews/a.avif',
    ]);
  });

  it('GIF：不删除原图级 AVIF 变体', () => {
    const targets = collectDeleteTargets(
      makeImage({ remote_key: 'dir/a.gif', content_type: 'image/gif' }),
    ).map((t) => t.remoteKey);
    expect(targets).toEqual([
      'dir/a.gif',
      'dir/a.webp',
      'dir/_previews/a.webp',
      'dir/_previews/a.avif',
    ]);
  });

  it('预览复用原图时不重复计算预览', () => {
    const targets = collectDeleteTargets(
      makeImage({ remote_key: 'a.png', preview_remote_key: 'a.png' }),
    ).map((t) => t.remoteKey);
    expect(targets).toEqual(['a.png', 'a.webp', 'a.avif']);
  });

  it('关闭派生文件：明细全部 skipped 时只删除原图', () => {
    const details = JSON.stringify([
      {
        role: 'original',
        format: 'webp',
        key: 'dir/_derived/a.png.webp',
        status: 'skipped',
        reason: '该图床已关闭派生文件',
      },
      {
        role: 'original',
        format: 'avif',
        key: 'dir/_derived/a.png.avif',
        status: 'skipped',
        reason: '该图床已关闭派生文件',
      },
      {
        role: 'preview',
        format: 'webp',
        key: 'dir/_derived/a.png.preview.webp',
        status: 'skipped',
        reason: '该图床已关闭派生文件',
      },
      {
        role: 'preview',
        format: 'avif',
        key: 'dir/_derived/a.png.preview.avif',
        status: 'skipped',
        reason: '该图床已关闭派生文件',
      },
    ]);
    const targets = collectDeleteTargets(
      makeImage({
        preview_remote_key: 'dir/a.png',
        preview_url: 'https://cdn.example.com/dir/a.png',
        preview_size: 0,
        variant_details: details,
        variants_generated: 0,
      }),
    ).map((t) => t.remoteKey);
    expect(targets).toEqual(['dir/a.png']);
  });
});

describe('collectDeleteTargets 使用变种明细', () => {
  const details = [
    { role: 'original' as const, format: 'webp' as const, key: 'dir/_derived/a.png.webp', status: 'done' as const },
    { role: 'original' as const, format: 'avif' as const, key: 'dir/_derived/a.png.avif', status: 'skipped' as const, reason: '原图已是 avif' },
    { role: 'preview' as const, format: 'webp' as const, key: 'dir/_derived/a.png.preview.webp', status: 'done' as const },
    { role: 'preview' as const, format: 'avif' as const, key: 'dir/_derived/a.png.preview.avif', status: 'failed' as const, reason: 'sharp 失败' },
  ];

  it('只删除 done 状态的变种', () => {
    const targets = collectDeleteTargets(
      makeImage({
        variant_details: JSON.stringify(details),
        preview_remote_key: 'dir/_derived/a.png.preview.webp',
      }),
    ).map((t) => t.remoteKey);
    expect(targets).toEqual([
      'dir/a.png',
      'dir/_derived/a.png.webp',
      'dir/_derived/a.png.preview.webp',
    ]);
  });

  it('按白名单顺序返回所有 done 变体及文件类型', () => {
    const allDone = details.map((item) => ({ ...item, status: 'done' as const }));
    const targets = collectDeleteTargets(
      makeImage({
        variant_details: JSON.stringify(allDone),
        preview_remote_key: 'dir/_derived/a.png.preview.webp',
      }),
    );

    expect(targets).toEqual([
      { remoteKey: 'dir/a.png', fileType: 'original' },
      { remoteKey: 'dir/_derived/a.png.webp', fileType: 'original_variant_webp' },
      { remoteKey: 'dir/_derived/a.png.avif', fileType: 'original_variant_avif' },
      { remoteKey: 'dir/_derived/a.png.preview.webp', fileType: 'preview' },
      { remoteKey: 'dir/_derived/a.png.preview.avif', fileType: 'preview_variant_avif' },
    ]);
  });

  it('明细缺少预览主对象时兜底 preview_remote_key', () => {
    const targets = collectDeleteTargets(
      makeImage({
        variant_details: JSON.stringify([details[0]]),
        preview_remote_key: 'dir/_derived/a.png.preview.webp',
      }),
    );
    expect(targets).toEqual([
      { remoteKey: 'dir/a.png', fileType: 'original' },
      { remoteKey: 'dir/_derived/a.png.webp', fileType: 'original_variant_webp' },
      { remoteKey: 'dir/_derived/a.png.preview.webp', fileType: 'preview' },
    ]);
  });

  it('明细为空时回退到历史命名规则', () => {
    const targets = collectDeleteTargets(
      makeImage({ variant_details: '[]' }),
    ).map((t) => t.remoteKey);
    expect(targets).toContain('dir/a.webp');
    expect(targets).toContain('dir/_previews/a.avif');
  });
});

describe('DeletionService', () => {
  let ctx: TestDb;
  let provider: FakeProvider;
  let service: DeletionService;
  let residuals: ResidualService;
  let providerConfigId: number;

  beforeEach(async () => {
    ctx = await createTestDb();
    const record = await ctx.repo.provider.create({
      provider_type: 'github',
      name: 'deletion-test',
      credentials_encrypted: '{}',
      settings_json: '{}',
    });
    providerConfigId = record.id;

    provider = new FakeProvider();
    const providerServiceStub = {
      getRecord: async () => record,
      instantiate: () => provider,
    } as unknown as ProviderService;

    service = new DeletionService(ctx.repo, providerServiceStub, silentLogger);
    residuals = new ResidualService(ctx.repo, providerServiceStub, silentLogger);
  });

  afterEach(() => {
    ctx.db.close();
  });

  async function createImage(overrides: Partial<CreateImageDTO> = {}) {
    return ctx.repo.image.create({
      provider_config_id: providerConfigId,
      folder_id: null,
      original_name: 'a.png',
      remote_key: 'dir/a.png',
      preview_remote_key: 'dir/_previews/a.webp',
      original_url: 'https://cdn.example.com/dir/a.png',
      preview_url: 'https://cdn.example.com/dir/_previews/a.webp',
      original_size: 100,
      preview_size: 10,
      content_type: 'image/png',
      width: 64,
      height: 64,
      folder_path: 'dir',
      content_hash: 'hash-a',
      tags: null,
      uploaded_at: '2026-12-09 00:00:00',
      last_synced_at: null,
      variants_generated: 1,
      ...overrides,
    });
  }

  it('完整硬删：删除原图、变体、预览并移除本地记录', async () => {
    const img = await createImage();

    const result = await service.remove(img.id);

    expect(result.deletedFiles).toBe(5);
    expect(result.residuals).toHaveLength(0);
    expect(provider.deleted).toEqual([
      'dir/a.png',
      'dir/a.webp',
      'dir/a.avif',
      'dir/_previews/a.webp',
      'dir/_previews/a.avif',
    ]);
    expect(await ctx.repo.image.findById(img.id)).toBeNull();
    // 删除后释放去重索引，重新上传同一图片不会被秒传到已 404 的旧地址
    expect(await ctx.repo.image.findByContentHash(providerConfigId, 'hash-a')).toBeNull();
  });

  it('原图删除失败：中止删除，保留图片记录，不产生残留', async () => {
    const img = await createImage();
    provider.deleteFailures['dir/a.png'] = new Error('permission denied');

    await expect(service.remove(img.id)).rejects.toMatchObject({
      code: 3004,
      message: expect.stringContaining('原图删除失败'),
    });

    expect(await ctx.repo.image.findById(img.id)).not.toBeNull();
    expect(provider.deleted).toEqual([]);
    expect(await ctx.repo.deletionResidual.count({ providerConfigId })).toBe(0);
  });

  it('变体删除失败：图片记录移除，失败文件写入残留', async () => {
    const img = await createImage();
    provider.deleteFailures['dir/a.avif'] = new Error('HTTP 500');

    const result = await service.remove(img.id);

    expect(result.deletedFiles).toBe(4);
    expect(result.residuals).toHaveLength(1);
    expect(result.residuals[0]).toMatchObject({
      remote_key: 'dir/a.avif',
      file_type: 'original_variant_avif',
      status: 'pending',
      attempts: 1,
      original_remote_key: 'dir/a.png',
    });
    expect(await ctx.repo.image.findById(img.id)).toBeNull();
    expect(provider.deleted).not.toContain('dir/a.avif');
  });

  it('重试残留：删除成功后标记 resolved', async () => {
    const img = await createImage();
    provider.deleteFailures['dir/a.webp'] = new Error('temporary');
    const result = await service.remove(img.id);
    const residualId = result.residuals[0]!.id;

    delete provider.deleteFailures['dir/a.webp'];
    const retried = await residuals.retryResiduals(providerConfigId, [residualId]);

    expect(retried[0]).toMatchObject({
      id: residualId,
      remoteKey: 'dir/a.webp',
      status: 'resolved',
    });
    const row = await ctx.repo.deletionResidual.findById(residualId);
    expect(row!.status).toBe('resolved');
    expect(row!.resolved_at).not.toBeNull();
  });

  it('残留文件已被新图片占用：标记 resolved 且不删除', async () => {
    await ctx.repo.deletionResidual.upsert({
      provider_config_id: providerConfigId,
      image_id: 99,
      original_name: 'old.png',
      original_remote_key: 'dir/a.png',
      remote_key: 'dir/a.avif',
      file_type: 'original_variant_avif',
      error_message: 'HTTP 500',
    });
    await createImage({ remote_key: 'dir/a.avif', content_type: 'image/avif' });
    const before = provider.deleted.length;

    const results = await residuals.retryResiduals(providerConfigId);

    expect(results[0]).toMatchObject({ remoteKey: 'dir/a.avif', status: 'resolved' });
    expect(provider.deleted.length).toBe(before);
    const rows = await ctx.repo.deletionResidual.findAll({ providerConfigId });
    expect(rows[0]!.status).toBe('resolved');
  });

  it('列表按状态筛选', async () => {
    await ctx.repo.deletionResidual.upsert({
      provider_config_id: providerConfigId,
      image_id: 1,
      original_name: 'a.png',
      original_remote_key: 'a.png',
      remote_key: 'a.webp',
      file_type: 'original_variant_webp',
      error_message: 'x',
    });
    const second = await ctx.repo.deletionResidual.upsert({
      provider_config_id: providerConfigId,
      image_id: 2,
      original_name: 'b.png',
      original_remote_key: 'b.png',
      remote_key: 'b.avif',
      file_type: 'original_variant_avif',
      error_message: 'y',
    });
    await ctx.repo.deletionResidual.markResolved(second.id);

    const pending = await residuals.listResiduals(providerConfigId, 'pending');
    const resolved = await residuals.listResiduals(providerConfigId, 'resolved');

    expect(pending.total).toBe(1);
    expect(pending.items[0]!.remote_key).toBe('a.webp');
    expect(resolved.total).toBe(1);
    expect(resolved.items[0]!.remote_key).toBe('b.avif');
  });
});
