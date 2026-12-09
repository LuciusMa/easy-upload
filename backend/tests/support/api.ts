import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../../src/app.js';
import type { ServiceContext } from '../../src/context.js';
import type { AppConfig } from '../../src/config/index.js';
import type { IRepository, CreateImageDTO } from '../../src/domain/IRepository.js';
import type { ImageRecord, ProviderConfigRecord } from '../../src/domain/entities.js';
import { AuthService } from '../../src/services/AuthService.js';
import { ProviderService } from '../../src/services/ProviderService.js';
import { UploadService } from '../../src/services/UploadService.js';
import { SyncService } from '../../src/services/SyncService.js';
import { ImageService } from '../../src/services/ImageService.js';
import { ImageRepairService } from '../../src/services/ImageRepairService.js';
import { DeletionService } from '../../src/services/DeletionService.js';
import { FolderDeletionService } from '../../src/services/FolderDeletionService.js';
import { ResidualService } from '../../src/services/ResidualService.js';
import { FolderService } from '../../src/services/FolderService.js';
import { StatsService } from '../../src/services/StatsService.js';
import { ReconcileService } from '../../src/services/ReconcileService.js';
import { ProgressTracker } from '../../src/services/ProgressTracker.js';
import { SharpProcessor } from '../../src/infrastructure/processor/SharpProcessor.js';
import { createTestDb, createTestConfig, FakeProvider, silentLogger } from '../helpers.js';

export interface ApiTestApp {
  app: FastifyInstance;
  ctx: ServiceContext;
  repo: IRepository;
  config: AppConfig;
  fake: FakeProvider;
  /** 已登录用户的 Bearer 头；认证关闭时为空对象 */
  auth: () => Record<string, string>;
  close: () => Promise<void>;
}

export interface CreateApiTestAppOptions {
  authEnabled?: boolean;
  deployMode?: 'server' | 'desktop';
  /** false 时不自动初始化管理员（用于验证初始化流程） */
  initialize?: boolean;
  username?: string;
  password?: string;
}

/** 测试管理员账号：刻意避开默认密码 admin1234，避免触发强制改密 */
export const TEST_ADMIN_USERNAME = 'admin';
export const TEST_ADMIN_PASSWORD = 'test-admin-123';

/**
 * 构建 API 级特征测试环境：
 * - 内存 SQLite + 真实迁移
 * - 真实 Service/Route 装配
 * - 仅把 ProviderService 的实例化替换成 FakeProvider，避免测试触网
 */
export async function createApiTestApp(
  options: CreateApiTestAppOptions = {},
): Promise<ApiTestApp> {
  const { repo, db } = await createTestDb();
  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'easyupload-api-'));
  const config = createTestConfig({
    authEnabled: options.authEnabled ?? true,
    deployMode: options.deployMode ?? 'server',
    upload: {
      maxFileSizeMB: 50,
      maxFilesPerRequest: 100,
      tempDir,
      concurrency: 3,
      githubConcurrency: 2,
    },
  });

  const tracker = new ProgressTracker();
  const auth = new AuthService(repo, config);
  const providers = new ProviderService(repo, config);
  const fake = new FakeProvider();

  // 用假图床替换真实图床实例化，路由与业务逻辑保持原样
  providers.instantiate = () => fake;
  providers.test = async () => ({ ok: true, message: '连接成功' });

  const processor = new SharpProcessor();
  const ctx: ServiceContext = {
    config,
    logger: silentLogger,
    repo,
    auth,
    providers,
    uploads: new UploadService(repo, processor, providers, tracker, config, silentLogger),
    sync: new SyncService(repo, providers, silentLogger),
    images: new ImageService(repo),
    imageRepair: new ImageRepairService(repo, providers, processor, config, silentLogger),
    deletions: new DeletionService(repo, providers, silentLogger),
    folderDeletions: new FolderDeletionService(
      repo,
      new DeletionService(repo, providers, silentLogger),
      silentLogger,
    ),
    residuals: new ResidualService(repo, providers, silentLogger),
    folders: new FolderService(repo),
    stats: new StatsService(repo),
    reconciles: new ReconcileService(repo, providers, silentLogger),
    tracker,
  };

  const app = await buildApp(ctx);
  await app.ready();

  let token = '';
  if (config.authEnabled && options.initialize !== false) {
    const username = options.username ?? TEST_ADMIN_USERNAME;
    const password = options.password ?? TEST_ADMIN_PASSWORD;
    await app.inject({
      method: 'POST',
      url: '/api/auth/initialize',
      payload: { username, password },
    });
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username, password },
    });
    token = login.json().data.token as string;
  }

  return {
    app,
    ctx,
    repo,
    config,
    fake,
    auth: () => (token ? { authorization: `Bearer ${token}` } : {}),
    async close() {
      await app.close();
      await db.close();
      await fs.rm(tempDir, { recursive: true, force: true });
    },
  };
}

/** 创建图床记录（绕过 HTTP，用于种子数据） */
export async function seedProvider(
  repo: IRepository,
  options: { name?: string; settings?: Record<string, unknown>; is_active?: number } = {},
): Promise<ProviderConfigRecord> {
  const record = await repo.provider.create({
    provider_type: 'github',
    name: options.name ?? '测试图床',
    credentials_encrypted: 'unused-in-tests',
    settings_json: JSON.stringify({
      owner: 'owner',
      repo: 'repo',
      branch: 'main',
      cdnType: 'jsdelivr',
      ...(options.settings ?? {}),
    }),
  });
  if (options.is_active !== undefined && options.is_active !== record.is_active) {
    await repo.provider.update(record.id, { is_active: options.is_active });
    return (await repo.provider.findById(record.id))!;
  }
  return record;
}

/** 创建图片记录（绕过 HTTP，用于种子数据） */
export async function seedImage(
  repo: IRepository,
  data: Partial<CreateImageDTO> & { provider_config_id: number },
): Promise<ImageRecord> {
  return repo.image.create({
    provider_config_id: data.provider_config_id,
    folder_id: data.folder_id ?? null,
    original_name: data.original_name ?? 'photo.png',
    remote_key: data.remote_key ?? 'photo.png',
    preview_remote_key: data.preview_remote_key ?? null,
    original_url: data.original_url ?? 'https://cdn.example.com/photo.png',
    preview_url: data.preview_url ?? null,
    original_size: data.original_size ?? 1024,
    preview_size: data.preview_size ?? null,
    content_type: data.content_type ?? 'image/png',
    width: data.width ?? 100,
    height: data.height ?? 100,
    folder_path: data.folder_path ?? '',
    content_hash: data.content_hash ?? null,
    tags: data.tags ?? null,
    uploaded_at: data.uploaded_at ?? '2026-01-01 00:00:00',
    last_synced_at: data.last_synced_at ?? null,
    variants_generated: data.variants_generated ?? 0,
    variant_details: data.variant_details ?? '[]',
  });
}

export interface MultipartFile {
  relativePath: string;
  filename?: string;
  contentType: string;
  data: Buffer;
}

/** 构造 multipart 请求体，用于 Fastify inject 覆盖上传路由 */
export function multipartPayload(
  fields: Record<string, string>,
  files: MultipartFile[],
): { payload: Buffer; contentType: string } {
  const boundary = `----EasyUploadTest${Date.now()}${Math.random().toString(16).slice(2)}`;
  const chunks: Buffer[] = [];
  for (const [name, value] of Object.entries(fields)) {
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
      ),
    );
  }
  for (const file of files) {
    const filename = file.filename ?? file.relativePath.split('/').pop() ?? 'file';
    chunks.push(
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="files"; filename="${filename}"\r\nContent-Type: ${file.contentType}\r\n\r\n`,
      ),
    );
    chunks.push(file.data);
    chunks.push(Buffer.from('\r\n'));
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`));
  return {
    payload: Buffer.concat(chunks),
    contentType: `multipart/form-data; boundary=${boundary}`,
  };
}

/** 轮询上传任务直到完成/失败（异步处理不阻塞响应） */
export async function waitUploadTask(
  app: FastifyInstance,
  auth: Record<string, string>,
  batchId: string,
  timeoutMs = 10_000,
): Promise<{ task: Record<string, unknown>; files: Record<string, unknown>[] }> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const resp = await app.inject({
      method: 'GET',
      url: `/api/uploads/${batchId}`,
      headers: auth,
    });
    const data = resp.json().data as {
      task: { status: string };
      files: Record<string, unknown>[];
    } | null;
    if (data && (data.task.status === 'completed' || data.task.status === 'failed')) {
      return data as { task: Record<string, unknown>; files: Record<string, unknown>[] };
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`上传任务 ${batchId} 超时未完成`);
}

/** 轮询文件夹删除任务直到完成/失败 */
export async function waitFolderDeletionTask(
  app: FastifyInstance,
  auth: Record<string, string>,
  taskId: string,
  timeoutMs = 10_000,
): Promise<Record<string, unknown>> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const resp = await app.inject({
      method: 'GET',
      url: `/api/folder-deletion-tasks/${taskId}`,
      headers: auth,
    });
    const data = resp.json().data as Record<string, unknown>;
    if (data.status === 'completed' || data.status === 'failed') return data;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`文件夹删除任务 ${taskId} 超时未完成`);
}
