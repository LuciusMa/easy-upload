import { z } from 'zod';
import dotenv from 'dotenv';
import path from 'node:path';

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  DEPLOY_MODE: z.enum(['server', 'desktop']).default('server'),

  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),

  AUTH_ENABLED: z
    .string()
    .default('true')
    .transform((v) => v === 'true'),
  JWT_SECRET: z.string().min(8, 'JWT_SECRET 至少 8 个字符'),
  APP_ENCRYPTION_KEY: z
    .string()
    .regex(/^[0-9a-fA-F]{64}$/, 'APP_ENCRYPTION_KEY 必须是 64 位 hex（32 字节）'),

  // 当前只实现 SQLite。未来接入其他数据库时，在这里扩展连接配置，
  // 并在 infrastructure/database 下新增对应 IRepository 实现。
  DB_PATH: z.string().default('./data/easyupload.db'),

  MAX_FILE_SIZE_MB: z.coerce.number().int().min(1).default(50),
  MAX_FILES_PER_REQUEST: z.coerce.number().int().min(1).default(100),
  TEMP_DIR: z.string().default('./data/tmp'),
  UPLOAD_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(3),
  GITHUB_UPLOAD_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(2),

  PREVIEW_MAX_EDGE: z.coerce.number().int().min(64).default(1280),
  PREVIEW_QUALITY: z.coerce.number().int().min(1).max(100).default(80),
  PREVIEW_AVIF_QUALITY: z.coerce.number().int().min(1).max(100).default(55),
  PREVIEW_SKIP_BELOW_KB: z.coerce.number().int().min(0).default(300),
  SVG_RASTER_MAX_EDGE: z.coerce.number().int().min(64).default(2000),

  TASK_RETENTION_MINUTES: z.coerce.number().int().min(1).default(30),
  REPAIR_CONCURRENCY: z.coerce.number().int().min(1).max(20).default(3),
  SYNC_SHRINK_RATIO: z.coerce.number().min(0).max(1).default(0.5),
  SYNC_SHRINK_MIN_DIFF: z.coerce.number().int().min(1).default(10),

  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  RATE_LIMIT_WINDOW: z.string().default('1 minute'),

  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  LOG_DIR: z.string().default('./data/logs'),

  CORS_ORIGINS: z.string().default('http://localhost:5173'),
});

/** 生产环境禁止直接使用的默认 JWT 密钥 */
const DEFAULT_JWT_SECRETS = new Set([
  'please-change-me-to-a-long-random-string',
  'easyupload-desktop-jwt-secret',
]);

/** 生产环境 JWT 密钥最小长度 */
const MIN_PRODUCTION_JWT_SECRET_LENGTH = 32;

export type AppConfig = Readonly<{
  nodeEnv: 'development' | 'production' | 'test';
  deployMode: 'server' | 'desktop';
  host: string;
  port: number;
  authEnabled: boolean;
  jwtSecret: string;
  encryptionKey: Buffer;
  db: { type: 'sqlite'; path: string };
  upload: {
    maxFileSizeMB: number;
    maxFilesPerRequest: number;
    tempDir: string;
    concurrency: number;
    githubConcurrency: number;
  };
  preview: {
    maxEdge: number;
    quality: number;
    avifQuality: number;
    skipBelowKB: number;
    svgRasterMaxEdge: number;
  };
  task: { retentionMs: number };
  repair: { concurrency: number };
  sync: { shrinkRatio: number; shrinkMinDiff: number };
  rateLimit: { max: number; timeWindow: string };
  log: { level: string; dir: string };
  corsOrigins: string[];
}>;

let cached: AppConfig | null = null;

/**
 * 加载并校验配置。缺关键配置（如 APP_ENCRYPTION_KEY）时直接抛出错误拒绝启动。
 */
export function loadConfig(): AppConfig {
  if (cached) return cached;

  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`环境变量配置校验失败:\n${issues}\n请参照 .env.example 配置 .env 后重启。`);
  }
  const env = parsed.data;

  if (env.NODE_ENV === 'production') {
    if (DEFAULT_JWT_SECRETS.has(env.JWT_SECRET)) {
      throw new Error(
        '生产环境不允许使用默认 JWT_SECRET，请设置为随机长字符串（如 openssl rand -hex 32）。',
      );
    }
    if (env.JWT_SECRET.length < MIN_PRODUCTION_JWT_SECRET_LENGTH) {
      throw new Error(
        `生产环境 JWT_SECRET 长度至少 ${MIN_PRODUCTION_JWT_SECRET_LENGTH} 位，请使用 openssl rand -hex 32 生成。`,
      );
    }
  }

  const db: AppConfig['db'] = { type: 'sqlite', path: path.resolve(env.DB_PATH) };

  // 桌面模式强制关闭认证
  const authEnabled = env.DEPLOY_MODE === 'desktop' ? false : env.AUTH_ENABLED;

  cached = Object.freeze({
    nodeEnv: env.NODE_ENV,
    deployMode: env.DEPLOY_MODE,
    host: env.HOST,
    port: env.PORT,
    authEnabled,
    jwtSecret: env.JWT_SECRET,
    encryptionKey: Buffer.from(env.APP_ENCRYPTION_KEY, 'hex'),
    db,
    upload: {
      maxFileSizeMB: env.MAX_FILE_SIZE_MB,
      maxFilesPerRequest: env.MAX_FILES_PER_REQUEST,
      tempDir: path.resolve(env.TEMP_DIR),
      concurrency: env.UPLOAD_CONCURRENCY,
      githubConcurrency: env.GITHUB_UPLOAD_CONCURRENCY,
    },
    preview: {
      maxEdge: env.PREVIEW_MAX_EDGE,
      quality: env.PREVIEW_QUALITY,
      avifQuality: env.PREVIEW_AVIF_QUALITY,
      skipBelowKB: env.PREVIEW_SKIP_BELOW_KB,
      svgRasterMaxEdge: env.SVG_RASTER_MAX_EDGE,
    },
    task: { retentionMs: env.TASK_RETENTION_MINUTES * 60 * 1000 },
    repair: { concurrency: env.REPAIR_CONCURRENCY },
    sync: { shrinkRatio: env.SYNC_SHRINK_RATIO, shrinkMinDiff: env.SYNC_SHRINK_MIN_DIFF },
    rateLimit: { max: env.RATE_LIMIT_MAX, timeWindow: env.RATE_LIMIT_WINDOW },
    log: { level: env.LOG_LEVEL, dir: env.LOG_DIR },
    corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  });

  return cached;
}

/** 仅测试用：重置缓存 */
export function _resetConfigForTest(): void {
  cached = null;
}
