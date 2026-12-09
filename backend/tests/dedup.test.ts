import { describe, it, expect, beforeAll } from 'vitest';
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

const testConfig = {
  preview: { maxEdge: 1280, quality: 80, skipBelowKB: 300 },
  upload: { tempDir: os.tmpdir(), maxFileSizeMB: 50, maxFilesPerRequest: 100 },
} as AppConfig;

/** 假 Provider：记录上传的 key，不真实上传 */
class FakeProvider {
  readonly providerType = 'fake';
  uploaded: string[] = [];
  async upload(params: UploadParams): Promise<UploadResult> {
    this.uploaded.push(params.remoteKey);
    return { remoteKey: params.remoteKey, size: params.file.byteLength, uploadedAt: new Date() };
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

async function makeImage(color: { r: number; g: number; b: number }): Promise<Buffer> {
  return sharp({ create: { width: 64, height: 64, channels: 3, background: color } })
    .png()
    .toBuffer();
}

describe('上传去重流水线（内存 SQLite 集成）', () => {
  let repo: SqliteRepository;
  let uploadService: UploadService;
  let fakeProvider: FakeProvider;
  let providerConfigId: number;
  let tmpFiles: string[] = [];

  beforeAll(async () => {
    const db = new Database(':memory:');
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
      name: 'test',
      credentials_encrypted: '{}',
      settings_json: JSON.stringify({ namingStrategy: 'keep', conflictStrategy: 'rename' }),
    });
    providerConfigId = record.id;

    fakeProvider = new FakeProvider();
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

  async function uploadAndWait(name: string, content: Buffer) {
    const tempPath = path.join(os.tmpdir(), `eu-test-${Date.now()}-${Math.random().toString(36).slice(2)}`);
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
    // 轮询任务完成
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

  it('首次上传成功落库并生成预览图', async () => {
    const buf = await makeImage({ r: 255, g: 0, b: 0 });
    const { files } = await uploadAndWait('first.png', buf);
    expect(files[0]!.status).toBe('done');
    expect(files[0]!.image_id).toBeTruthy();

    const img = await repo.image.findById(files[0]!.image_id!);
    expect(img).toBeTruthy();
    expect(img!.content_hash).toMatch(/^[0-9a-f]{16}$/);
    // 小图早停：预览图复用原图 key
    expect(img!.preview_remote_key).toBe(img!.remote_key);
    // 原图上传 1 次（预览复用不再上传）
    expect(fakeProvider.uploaded).toContain('first.png');
  });

  it('相同内容再次上传命中秒传，不产生新记录', async () => {
    const buf = await makeImage({ r: 255, g: 0, b: 0 }); // 与上次完全相同
    const before = await repo.image.count({ providerConfigId });
    const uploadedBefore = fakeProvider.uploaded.length;

    const { files } = await uploadAndWait('second-copy.png', buf);
    expect(files[0]!.status).toBe('dedup_hit');

    const after = await repo.image.count({ providerConfigId });
    expect(after).toBe(before); // 无新记录
    expect(fakeProvider.uploaded.length).toBe(uploadedBefore); // 无新上传
  });

  it('不同内容同名触发 rename 冲突策略', async () => {
    const buf = await makeImage({ r: 0, g: 255, b: 0 }); // 不同内容
    const { files } = await uploadAndWait('first.png', buf);
    expect(files[0]!.status).toBe('done');

    const img = await repo.image.findById(files[0]!.image_id!);
    expect(img!.remote_key).toBe('first-1.png');
  });
});
