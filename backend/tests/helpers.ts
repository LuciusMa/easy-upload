import Database from 'better-sqlite3';
import { runMigrations, type DbConnection } from '../src/infrastructure/database/connection.js';
import { SqliteRepository } from '../src/infrastructure/database/SqliteRepository.js';
import type { AppConfig } from '../src/config/index.js';
import type { Logger } from '../src/shared/logger.js';
import type {
  IImageProvider,
  ListObjectResult,
  ListObjectsResult,
  UploadParams,
  UploadResult,
} from '../src/domain/IImageProvider.js';

export const silentLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
  debug: () => {},
} as unknown as Logger;

export interface TestDb {
  db: Database.Database;
  conn: DbConnection;
  repo: SqliteRepository;
}

/** 创建内存 SQLite，执行当前 schema 迁移 */
export async function createTestDb(): Promise<TestDb> {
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
  return { db, conn, repo: new SqliteRepository(db) };
}

/** 构造测试用 AppConfig，只覆盖测试关心的字段 */
export function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  const base: AppConfig = {
    nodeEnv: 'test',
    deployMode: 'server',
    host: '127.0.0.1',
    port: 0,
    authEnabled: true,
    jwtSecret: 'test-secret-at-least-8-chars',
    encryptionKey: Buffer.alloc(32, 7),
    db: { type: 'sqlite', path: ':memory:' },
    upload: {
      maxFileSizeMB: 50,
      maxFilesPerRequest: 100,
      tempDir: '/tmp',
      concurrency: 3,
      githubConcurrency: 2,
    },
    preview: {
      maxEdge: 1280,
      quality: 80,
      avifQuality: 55,
      skipBelowKB: 300,
      svgRasterMaxEdge: 2000,
    },
    task: { retentionMs: 30 * 60 * 1000 },
    repair: { concurrency: 3 },
    sync: { shrinkRatio: 0.5, shrinkMinDiff: 10 },
    rateLimit: { max: 300, timeWindow: '1 minute' },
    log: { level: 'error', dir: '/tmp' },
    corsOrigins: [],
  };
  return { ...base, ...overrides } as AppConfig;
}

/** 内存版 Provider：记录上传/删除，返回可控远程列表 */
export class FakeProvider implements IImageProvider {
  readonly providerType = 'fake';
  objects: ListObjectResult[] = [];
  uploaded: { remoteKey: string; contentType: string; file: Buffer }[] = [];
  deleted: string[] = [];
  deleteFailures: Record<string, Error> = {};
  originalBase = 'https://cdn.example.com';
  previewBase = 'https://cdn.example.com';
  listError: Error | null = null;
  listIncomplete = false;
  uploadError: Error | null = null;

  async upload(params: UploadParams): Promise<UploadResult> {
    if (this.uploadError) throw this.uploadError;
    this.uploaded.push({
      remoteKey: params.remoteKey,
      contentType: params.contentType,
      file: params.file,
    });
    return {
      remoteKey: params.remoteKey,
      size: params.file.byteLength,
      uploadedAt: new Date(),
    };
  }

  async delete(remoteKey: string): Promise<void> {
    const failure = this.deleteFailures[remoteKey];
    if (failure) throw failure;
    this.deleted.push(remoteKey);
  }

  async listObjects(): Promise<ListObjectsResult> {
    if (this.listError) throw this.listError;
    return { objects: this.objects, incomplete: this.listIncomplete };
  }

  getOriginalURL(remoteKey: string): string {
    return `${this.originalBase}/${remoteKey}`;
  }

  getPreviewURL(remoteKey: string): string {
    return `${this.previewBase}/${remoteKey}`;
  }

  async validateConfig(): Promise<boolean> {
    return true;
  }
}

export function remoteObject(remoteKey: string, size = 100): ListObjectResult {
  return { remoteKey, size, lastModified: new Date(0) };
}
