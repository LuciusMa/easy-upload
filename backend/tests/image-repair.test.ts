import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ImageRepairService, type RepairTaskSnapshot } from '../src/services/ImageRepairService.js';
import type { ProviderService } from '../src/services/ProviderService.js';
import type { IImageProcessor } from '../src/domain/IImageProcessor.js';
import type { CreateImageDTO } from '../src/domain/IRepository.js';
import {
  FakeProvider,
  createTestConfig,
  createTestDb,
  remoteObject,
  silentLogger,
  type TestDb,
} from './helpers.js';

describe('ImageRepairService 派生文件修复', () => {
  let ctx: TestDb;
  let provider: FakeProvider;
  let processor: IImageProcessor;
  let service: ImageRepairService;
  let providerConfigId: number;
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(async () => {
    ctx = await createTestDb();
    const record = await ctx.repo.provider.create({
      provider_type: 'github',
      name: 'repair-test',
      credentials_encrypted: '{}',
      settings_json: '{}',
    });
    providerConfigId = record.id;

    provider = new FakeProvider();
    const providerServiceStub = {
      getRecord: async () => record,
      instantiate: () => provider,
    } as unknown as ProviderService;

    processor = {
      generatePreview: vi.fn(async () => ({
        buffer: Buffer.from('preview-webp'),
        width: 64,
        height: 64,
        skipped: false,
      })),
      generatePreviewAvif: vi.fn(async () => Buffer.from('preview-avif')),
      generateOriginalVariants: vi.fn(async () => ({
        webp: Buffer.from('original-webp'),
        avif: Buffer.from('original-avif'),
      })),
    } as unknown as IImageProcessor;

    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    service = new ImageRepairService(
      ctx.repo,
      providerServiceStub,
      processor,
      createTestConfig({ preview: { maxEdge: 1280, quality: 80, skipBelowKB: 0 } }),
      silentLogger,
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    ctx.db.close();
  });

  async function createImage(overrides: Partial<CreateImageDTO> = {}) {
    return ctx.repo.image.create({
      provider_config_id: providerConfigId,
      folder_id: null,
      original_name: 'a.jpg',
      remote_key: 'a.jpg',
      preview_remote_key: null,
      original_url: 'https://cdn.example.com/a.jpg',
      preview_url: null,
      original_size: 200,
      preview_size: null,
      content_type: 'image/jpeg',
      width: 64,
      height: 64,
      folder_path: '',
      content_hash: 'hash-a',
      tags: null,
      uploaded_at: '2026-12-08 00:00:00',
      last_synced_at: null,
      variants_generated: 0,
      ...overrides,
    });
  }

  async function waitTask(taskId: string): Promise<RepairTaskSnapshot> {
    for (let i = 0; i < 200; i++) {
      const task = service.getRepairTask(taskId);
      if (task.status !== 'running') return task;
      await new Promise((r) => setTimeout(r, 5));
    }
    throw new Error('修复任务超时');
  }

  it('补齐预览时同时生成 webp 与 avif 并写入明细', async () => {
    await createImage();
    fetchMock.mockResolvedValue(new Response(Buffer.alloc(500, 1), { status: 200 }));

    const started = await service.startRepair(providerConfigId, {
      preview: true,
      variants: false,
      force: false,
    });
    const task = await waitTask(started.taskId);

    expect(task).toMatchObject({ status: 'completed', updatedImages: 1, failedCount: 0 });
    expect(provider.uploaded.map((u) => u.remoteKey).sort()).toEqual([
      '_derived/a.jpg.preview.avif',
      '_derived/a.jpg.preview.webp',
    ]);

    const image = (await ctx.repo.image.findAll({ providerConfigId, limit: 10 }))[0]!;
    expect(image.preview_remote_key).toBe('_derived/a.jpg.preview.webp');
    expect(image.variants_generated).toBe(2);
  });

  it('原图小于阈值时复用原图，不生成预览文件', async () => {
    await createImage();
    fetchMock.mockResolvedValue(new Response(Buffer.alloc(200, 1), { status: 200 }));
    (processor.generatePreview as ReturnType<typeof vi.fn>).mockResolvedValue({
      buffer: Buffer.from('unused'),
      width: 10,
      height: 10,
      skipped: true,
    });

    const smallService = new ImageRepairService(
      ctx.repo,
      { getRecord: async () => await ctx.repo.provider.findById(providerConfigId), instantiate: () => provider } as unknown as ProviderService,
      processor,
      createTestConfig({ preview: { maxEdge: 1280, quality: 80, skipBelowKB: 1 } }),
      silentLogger,
    );

    const started = await smallService.startRepair(providerConfigId, {
      preview: true,
      variants: false,
      force: false,
    });
    let task = smallService.getRepairTask(started.taskId);
    for (let i = 0; i < 200 && task.status === 'running'; i++) {
      await new Promise((r) => setTimeout(r, 5));
      task = smallService.getRepairTask(started.taskId);
    }

    expect(task.status).toBe('completed');
    expect(provider.uploaded).toHaveLength(0);
    const image = (await ctx.repo.image.findAll({ providerConfigId, limit: 10 }))[0]!;
    expect(image.preview_remote_key).toBe('a.jpg');
    expect(image.preview_url).toBe('https://cdn.example.com/a.jpg');
  });

  it('补齐原图 webp / avif 变体并记录明细', async () => {
    await createImage();
    fetchMock.mockResolvedValue(new Response(Buffer.alloc(500, 1), { status: 200 }));

    const started = await service.startRepair(providerConfigId, {
      preview: false,
      variants: true,
      force: false,
    });
    const task = await waitTask(started.taskId);

    expect(task).toMatchObject({ status: 'completed', updatedImages: 1 });
    expect(provider.uploaded.map((u) => u.remoteKey).sort()).toEqual([
      '_derived/a.jpg.avif',
      '_derived/a.jpg.webp',
    ]);
    const image = (await ctx.repo.image.findAll({ providerConfigId, limit: 10 }))[0]!;
    expect(image.variants_generated).toBe(2);
  });

  it('已有完整派生文件时不重复上传', async () => {
    const details = JSON.stringify([
      { role: 'original', format: 'webp', key: '_derived/a.jpg.webp', status: 'done' },
      { role: 'original', format: 'avif', key: '_derived/a.jpg.avif', status: 'done' },
      { role: 'preview', format: 'webp', key: '_derived/a.jpg.preview.webp', status: 'done' },
      { role: 'preview', format: 'avif', key: '_derived/a.jpg.preview.avif', status: 'done' },
    ]);
    await createImage({
      preview_remote_key: '_derived/a.jpg.preview.webp',
      preview_url: 'https://cdn.example.com/_derived/a.jpg.preview.webp',
      preview_size: 10,
      variant_details: details,
      variants_generated: 4,
    });
    provider.objects = [
      remoteObject('a.jpg', 200),
      remoteObject('_derived/a.jpg.webp', 10),
      remoteObject('_derived/a.jpg.avif', 10),
      remoteObject('_derived/a.jpg.preview.webp', 10),
      remoteObject('_derived/a.jpg.preview.avif', 10),
    ];
    fetchMock.mockResolvedValue(new Response(Buffer.alloc(500, 1), { status: 200 }));

    const started = await service.startRepair(providerConfigId, {
      preview: true,
      variants: true,
      force: false,
    });
    const task = await waitTask(started.taskId);

    expect(task).toMatchObject({ status: 'completed', updatedImages: 0, skippedImages: 1 });
    expect(provider.uploaded).toHaveLength(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('单张下载失败不中断其他图片', async () => {
    await createImage();
    await createImage({
      remote_key: 'b.jpg',
      original_name: 'b.jpg',
      original_url: 'https://cdn.example.com/b.jpg',
      content_hash: 'hash-b',
    });
    fetchMock.mockImplementation(async (url: string | URL | Request) => {
      const target = String(url);
      if (target.includes('a.jpg')) return new Response('not found', { status: 404 });
      return new Response(Buffer.alloc(500, 1), { status: 200 });
    });

    const started = await service.startRepair(providerConfigId, {
      preview: true,
      variants: false,
      force: false,
    });
    const task = await waitTask(started.taskId);

    expect(task.status).toBe('completed');
    expect(task.failedCount).toBe(1);
    expect(task.failedImageDetails[0]!.name).toBe('a.jpg');
    expect(task.failedImageDetails[0]!.error).toContain('404');
    expect(task.updatedImages).toBe(1);
  });

  it('修复前统计缺失预览与缺失变体的数量', async () => {
    await createImage();
    await createImage({
      remote_key: 'b.png',
      original_name: 'b.png',
      original_url: 'https://cdn.example.com/b.png',
      content_type: 'image/png',
      content_hash: 'hash-b',
      preview_remote_key: '_derived/b.png.preview.webp',
      variant_details: JSON.stringify([
        { role: 'original', format: 'webp', key: '_derived/b.png.webp', status: 'done' },
        { role: 'original', format: 'avif', key: '_derived/b.png.avif', status: 'done' },
        { role: 'preview', format: 'webp', key: '_derived/b.png.preview.webp', status: 'done' },
        { role: 'preview', format: 'avif', key: '_derived/b.png.preview.avif', status: 'done' },
      ]),
    });

    const summary = await service.repairSummary(providerConfigId);

    expect(summary).toEqual({ total: 2, missingPreview: 1, missingVariants: 1 });
  });

  it('图床关闭派生文件时统计为 0 且拒绝启动修复', async () => {
    await createImage();
    await ctx.repo.provider.update(providerConfigId, {
      settings_json: JSON.stringify({ generateDerivatives: false }),
    });
    const disabled = new ImageRepairService(
      ctx.repo,
      {
        getRecord: async () => (await ctx.repo.provider.findById(providerConfigId))!,
        instantiate: () => provider,
      } as unknown as ProviderService,
      processor,
      createTestConfig(),
      silentLogger,
    );

    await expect(disabled.repairSummary(providerConfigId)).resolves.toEqual({
      total: 1,
      missingPreview: 0,
      missingVariants: 0,
    });
    await expect(
      disabled.startRepair(providerConfigId, { preview: true, variants: true, force: false }),
    ).rejects.toThrow(/已关闭派生文件/);
  });
});
