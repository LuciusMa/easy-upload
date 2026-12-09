import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import Database from 'better-sqlite3';
import sharp from 'sharp';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { SqliteRepository } from '../src/infrastructure/database/SqliteRepository.js';
import { runMigrations, type DbConnection } from '../src/infrastructure/database/connection.js';
import { UploadService } from '../src/services/UploadService.js';
import { SharpProcessor } from '../src/infrastructure/processor/SharpProcessor.js';
import { ProgressTracker } from '../src/services/ProgressTracker.js';
import type { ProviderService } from '../src/services/ProviderService.js';
import type { AppConfig } from '../src/config/index.js';
import type { Logger } from '../src/shared/logger.js';
import type { UploadParams, UploadResult } from '../src/domain/IImageProvider.js';

const silentLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
} as unknown as Logger;

/** skipBelowKB=0：强制小图也生成独立预览，便于验证预览变体 */
const testConfig = {
  preview: { maxEdge: 1280, quality: 80, skipBelowKB: 0 },
  upload: { tempDir: os.tmpdir(), maxFileSizeMB: 50, maxFilesPerRequest: 100 },
} as AppConfig;

interface UploadedObject {
  key: string;
  contentType: string;
  body: Buffer;
}

/** 假 Provider：记录上传内容；可按 key 模拟上传失败 */
class RecordingProvider {
  readonly providerType = 'fake';
  uploaded: UploadedObject[] = [];
  failKeys = new Set<string>();
  batchCalls: string[][] = [];

  async upload(params: UploadParams): Promise<UploadResult> {
    if (this.failKeys.has(params.remoteKey)) {
      throw new Error(`mock upload failed: ${params.remoteKey}`);
    }
    this.uploaded.push({
      key: params.remoteKey,
      contentType: params.contentType,
      body: params.file,
    });
    return { remoteKey: params.remoteKey, size: params.file.byteLength, uploadedAt: new Date() };
  }

  async uploadMany(params: UploadParams[]) {
    this.batchCalls.push(params.map((p) => p.remoteKey));
    const results: Array<{
      remoteKey: string;
      ok: boolean;
      result?: UploadResult;
      error?: string;
    }> = [];
    for (const item of params) {
      try {
        results.push({ remoteKey: item.remoteKey, ok: true, result: await this.upload(item) });
      } catch (e) {
        results.push({ remoteKey: item.remoteKey, ok: false, error: (e as Error).message });
      }
    }
    return results;
  }

  async delete(): Promise<void> {}
  async listObjects() {
    return { objects: [] };
  }
  getOriginalURL(key: string): string {
    return `https://cdn.example.com/${key}`;
  }
  getPreviewURL(key: string): string {
    return `https://cdn.example.com/${key}`;
  }
  async validateConfig(): Promise<boolean> {
    return true;
  }
}

async function makePng(width = 64, height = 64, format: 'png' | 'webp' = 'png'): Promise<Buffer> {
  const base = sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 40, g: 120, b: 200 },
    },
  });
  return format === 'webp' ? base.webp().toBuffer() : base.png().toBuffer();
}

describe('上传流水线 WebP/AVIF 变体', () => {
  let db: Database.Database;
  let repo: SqliteRepository;
  let uploadService: UploadService;
  let fakeProvider: RecordingProvider;
  let providerConfigId: number;
  const tmpFiles: string[] = [];

  beforeEach(async () => {
    db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    const conn: DbConnection = {
      driver: 'sqlite',
      sqlite: db,
      async close() {
        db.close();
      },
    };
    await runMigrations(conn, silentLogger);
    repo = new SqliteRepository(db);

    const record = await repo.provider.create({
      provider_type: 'github',
      name: 'variant-test',
      credentials_encrypted: '{}',
      settings_json: JSON.stringify({ namingStrategy: 'keep', conflictStrategy: 'rename' }),
    });
    providerConfigId = record.id;

    fakeProvider = new RecordingProvider();
    const providerServiceStub = {
      getRecord: async () => record,
      instantiate: () => fakeProvider,
    } as unknown as ProviderService;

    uploadService = new UploadService(
      repo,
      new SharpProcessor(),
      providerServiceStub,
      new ProgressTracker(),
      testConfig,
      silentLogger,
    );
  });

  afterEach(async () => {
    await Promise.all(tmpFiles.splice(0).map((p) => fs.unlink(p).catch(() => undefined)));
    db.close();
  });

  async function uploadAndWait(name: string, content: Buffer, contentType: string) {
    const tempPath = path.join(
      os.tmpdir(),
      `eu-variant-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    await fs.writeFile(tempPath, content);
    tmpFiles.push(tempPath);

    const { batchId } = await uploadService.startBatch(providerConfigId, [
      {
        tempPath,
        relativePath: name,
        originalName: name,
        contentType,
        size: content.byteLength,
      },
    ]);

    for (let i = 0; i < 100; i++) {
      const task = await repo.uploadTask.findByBatchId(batchId);
      if (task && (task.status === 'completed' || task.status === 'failed')) {
        const files = await repo.uploadTask.listFiles(task.id);
        return { task, files };
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('任务超时未完成');
  }

  it('PNG 上传：原图与预览都生成 WebP + AVIF 变体', async () => {
    const png = await makePng(64, 64);
    const { files } = await uploadAndWait('png-var.png', png, 'image/png');

    expect(files[0]!.status).toBe('done');
    const img = await repo.image.findById(files[0]!.image_id!);
    expect(img).toBeTruthy();
    expect(img!.variants_generated).toBe(4);
    expect(img!.preview_remote_key).toBe('_derived/png-var.png.preview.webp');

    const keys = fakeProvider.uploaded.map((u) => u.key).sort();
    expect(keys).toEqual(
      [
        '_derived/png-var.png.avif',
        '_derived/png-var.png.preview.avif',
        '_derived/png-var.png.preview.webp',
        '_derived/png-var.png.webp',
        'png-var.png',
      ].sort(),
    );

    // 原图与 4 个变体应合并为一次批量上传
    expect(fakeProvider.batchCalls).toHaveLength(1);
    expect(fakeProvider.batchCalls[0]).toHaveLength(5);

    const byKey = new Map(fakeProvider.uploaded.map((u) => [u.key, u]));
    expect(byKey.get('png-var.png')!.contentType).toBe('image/png');
    expect(byKey.get('_derived/png-var.png.webp')!.contentType).toBe('image/webp');
    expect(byKey.get('_derived/png-var.png.avif')!.contentType).toBe('image/avif');
    expect(byKey.get('_derived/png-var.png.preview.webp')!.contentType).toBe('image/webp');
    expect(byKey.get('_derived/png-var.png.preview.avif')!.contentType).toBe('image/avif');

    // 原图变体不 resize
    const originalWebp = await sharp(byKey.get('_derived/png-var.png.webp')!.body).metadata();
    expect(originalWebp.format).toBe('webp');
    expect(originalWebp.width).toBe(64);
    expect(originalWebp.height).toBe(64);

    const originalAvif = await sharp(byKey.get('_derived/png-var.png.avif')!.body).metadata();
    expect(originalAvif.compression).toBe('av1');
    expect(originalAvif.width).toBe(64);
    expect(originalAvif.height).toBe(64);

    // 预览变体同样可解码
    const previewWebp = await sharp(byKey.get('_derived/png-var.png.preview.webp')!.body).metadata();
    expect(previewWebp.format).toBe('webp');
    const previewAvif = await sharp(byKey.get('_derived/png-var.png.preview.avif')!.body).metadata();
    expect(previewAvif.compression).toBe('av1');

    // 变种明细全部标记 done
    const details = JSON.parse(img!.variant_details ?? '[]') as Array<{ status: string }>;
    expect(details).toHaveLength(4);
    expect(details.every((d) => d.status === 'done')).toBe(true);
  });

  it('原图已是 WebP：不重复上传 WebP 变体，仍生成 AVIF 与预览变体', async () => {
    const webp = await makePng(48, 32, 'webp');
    const { files } = await uploadAndWait('photo.webp', webp, 'image/webp');

    expect(files[0]!.status).toBe('done');
    const img = await repo.image.findById(files[0]!.image_id!);
    expect(img!.variants_generated).toBe(3);

    const keys = fakeProvider.uploaded.map((u) => u.key);
    expect(keys.filter((k) => k === 'photo.webp')).toHaveLength(1); // 只有原图，没有同名 WebP 变体
    expect(keys).toContain('_derived/photo.webp.avif');
    expect(keys).toContain('_derived/photo.webp.preview.webp');
    expect(keys).toContain('_derived/photo.webp.preview.avif');
    expect(keys).toHaveLength(4);

    // 跳过的 WebP 变种必须落库为 skipped，而不是缺失
    const details = JSON.parse(img!.variant_details ?? '[]') as Array<{
      role: string;
      format: string;
      status: string;
      reason?: string;
    }>;
    const webpDetail = details.find((d) => d.role === 'original' && d.format === 'webp');
    expect(webpDetail?.status).toBe('skipped');
    expect(webpDetail?.reason).toBeTruthy();
  });

  it('AVIF 变体上传失败不阻断整张图片', async () => {
    fakeProvider.failKeys.add('_derived/failure.png.avif');
    fakeProvider.failKeys.add('_derived/failure.png.preview.avif');

    const png = await makePng(64, 64);
    const { files } = await uploadAndWait('failure.png', png, 'image/png');

    expect(files[0]!.status).toBe('done');
    const img = await repo.image.findById(files[0]!.image_id!);
    expect(img).toBeTruthy();
    expect(img!.variants_generated).toBe(2);

    const keys = fakeProvider.uploaded.map((u) => u.key);
    expect(keys).toContain('failure.png');
    expect(keys).toContain('_derived/failure.png.webp');
    expect(keys).toContain('_derived/failure.png.preview.webp');
    expect(keys).not.toContain('_derived/failure.png.avif');
    expect(keys).not.toContain('_derived/failure.png.preview.avif');
    expect(keys).toHaveLength(3);

    // 上传失败的变种必须落库为 failed 并带原因
    const details = JSON.parse(img!.variant_details ?? '[]') as Array<{
      role: string;
      format: string;
      status: string;
      reason?: string;
    }>;
    const failed = details.filter((d) => d.status === 'failed');
    expect(failed).toHaveLength(2);
    expect(failed.every((d) => !!d.reason)).toBe(true);
  });
});
