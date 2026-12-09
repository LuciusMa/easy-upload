import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UploadService } from '../src/services/UploadService.js';
import { SharpProcessor } from '../src/infrastructure/processor/SharpProcessor.js';
import { ProgressTracker } from '../src/services/ProgressTracker.js';
import { StatsService } from '../src/services/StatsService.js';
import { parseVariantDetails } from '../src/domain/variants.js';
import type { ProviderService } from '../src/services/ProviderService.js';
import {
  FakeProvider,
  createTestConfig,
  createTestDb,
  silentLogger,
  type TestDb,
} from './helpers.js';

/**
 * 图床关闭派生文件（settings.generateDerivatives=false）时的上传行为。
 * 期望：只上传原图，预览字段指向原图，variant_details 写入 4 条 skipped。
 */
describe('关闭派生文件后的上传流水线', () => {
  let ctx: TestDb;
  let provider: FakeProvider;
  let uploadService: UploadService;
  let providerConfigId: number;
  const tmpFiles: string[] = [];

  beforeAll(async () => {
    ctx = await createTestDb();
    const record = await ctx.repo.provider.create({
      provider_type: 'github',
      name: 'no-derivatives',
      credentials_encrypted: '{}',
      settings_json: JSON.stringify({
        namingStrategy: 'keep',
        conflictStrategy: 'rename',
        generateDerivatives: false,
      }),
    });
    providerConfigId = record.id;

    provider = new FakeProvider();
    const providerServiceStub = {
      getRecord: async () => record,
      instantiate: () => provider,
    } as unknown as ProviderService;

    uploadService = new UploadService(
      ctx.repo,
      new SharpProcessor(),
      providerServiceStub,
      new ProgressTracker(),
      createTestConfig(),
      silentLogger,
    );
  });

  afterAll(async () => {
    await Promise.all(tmpFiles.map((p) => fs.unlink(p).catch(() => undefined)));
    ctx.db.close();
  });

  async function makeImage(): Promise<Buffer> {
    return sharp({ create: { width: 64, height: 64, channels: 3, background: { r: 10, g: 20, b: 30 } } })
      .png()
      .toBuffer();
  }

  async function uploadAndWait(name: string, content: Buffer) {
    const tempPath = path.join(
      os.tmpdir(),
      `eu-no-deriv-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await fs.writeFile(tempPath, content);
    tmpFiles.push(tempPath);

    const { batchId } = await uploadService.startBatch(providerConfigId, [
      {
        tempPath,
        relativePath: name,
        originalName: name,
        contentType: 'image/png',
        size: content.byteLength,
      },
    ]);

    for (let i = 0; i < 100; i++) {
      const task = await ctx.repo.uploadTask.findByBatchId(batchId);
      if (task && (task.status === 'completed' || task.status === 'failed')) {
        return { task, files: await ctx.repo.uploadTask.listFiles(task.id) };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('任务超时未完成');
  }

  it('只上传原图，预览字段指向原图，写入 4 条 skipped 明细', async () => {
    const buf = await makeImage();
    const { files } = await uploadAndWait('plain.png', buf);

    expect(files[0]!.status).toBe('done');
    expect(files[0]!.image_id).toBeTruthy();

    const image = await ctx.repo.image.findById(files[0]!.image_id!);
    expect(image).toBeTruthy();
    expect(provider.uploaded.map((u) => u.remoteKey)).toEqual(['plain.png']);
    expect(image!.preview_remote_key).toBe('plain.png');
    expect(image!.preview_url).toBe(image!.original_url);
    expect(image!.preview_size).toBe(0);
    expect(image!.variants_generated).toBe(0);

    const details = parseVariantDetails(image!.variant_details);
    expect(details.map((d) => `${d.role}:${d.format}:${d.status}`)).toEqual([
      'original:webp:skipped',
      'original:avif:skipped',
      'preview:webp:skipped',
      'preview:avif:skipped',
    ]);
    expect(details.map((d) => d.key)).toEqual([
      '_derived/plain.png.webp',
      '_derived/plain.png.avif',
      '_derived/plain.png.preview.webp',
      '_derived/plain.png.preview.avif',
    ]);
    expect(details.every((d) => d.reason === '该图床已关闭派生文件')).toBe(true);
  });

  it('预览占用统计为 0，不重复计算原图大小', async () => {
    const stats = await new StatsService(ctx.repo).overview(providerConfigId);
    expect(stats.totalImages).toBe(1);
    expect(stats.totalPreviewSize).toBe(0);
    expect(stats.totalSize).toBeGreaterThan(0);
  });
});
