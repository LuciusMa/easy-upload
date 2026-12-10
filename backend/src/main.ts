import { loadConfig } from './config/index.js';
import { createLogger } from './shared/logger.js';
import { createConnection, runMigrations } from './infrastructure/database/connection.js';
import { createRepository } from './infrastructure/database/repositoryFactory.js';
import { SharpProcessor } from './infrastructure/processor/SharpProcessor.js';
import { AuthService } from './services/AuthService.js';
import { ProviderService } from './services/ProviderService.js';
import { UploadService } from './services/UploadService.js';
import { SyncService } from './services/SyncService.js';
import { ImageService } from './services/ImageService.js';
import { ImageRepairService } from './services/ImageRepairService.js';
import { DeletionService } from './services/DeletionService.js';
import { FolderDeletionService } from './services/FolderDeletionService.js';
import { ResidualService } from './services/ResidualService.js';
import { FolderService } from './services/FolderService.js';
import { StatsService } from './services/StatsService.js';
import { ReconcileService } from './services/ReconcileService.js';
import { ProgressTracker } from './services/ProgressTracker.js';
import type { IRepository } from './domain/IRepository.js';
import type { ServiceContext } from './context.js';
import { buildApp } from './app.js';

async function main(): Promise<void> {
  // 1. 配置（校验失败直接退出）
  const config = loadConfig();
  const logger = createLogger({
    level: config.log.level,
    logDir: config.log.dir,
    nodeEnv: config.nodeEnv,
  });
  logger.info('EasyUpload 后端启动中', {
    nodeEnv: config.nodeEnv,
    deployMode: config.deployMode,
    authEnabled: config.authEnabled,
  });

  // 2. 数据库连接与迁移
  const conn = createConnection(config, logger);
  await runMigrations(conn, logger);

  // 3. 仓储（业务层只依赖 IRepository，具体实现由工厂选择）
  const repo: IRepository = createRepository(conn);

  // 上次进程异常退出（崩溃/被强杀）时同步记录会停在 running，启动时统一收尾
  const interrupted = await repo.syncLog.markInterrupted('同步未完成（后端进程中断）');
  if (interrupted > 0) {
    logger.warn('已将中断的同步记录标记为失败', { count: interrupted });
  }

  // 4. 服务装配
  const tracker = new ProgressTracker();
  const auth = new AuthService(repo, config);
  const providers = new ProviderService(repo, config);
  const processor = new SharpProcessor({
    avifQuality: config.preview.avifQuality,
    svgRasterMaxEdge: config.preview.svgRasterMaxEdge,
    logger,
  });
  const uploads = new UploadService(repo, processor, providers, tracker, config, logger);
  const sync = new SyncService(repo, providers, logger, {
    shrinkRatio: config.sync.shrinkRatio,
    shrinkMinDiff: config.sync.shrinkMinDiff,
  });
  const images = new ImageService(repo);
  const imageRepair = new ImageRepairService(repo, providers, processor, config, logger);
  const deletions = new DeletionService(repo, providers, logger);
  const folderDeletions = new FolderDeletionService(repo, deletions, logger, config.task.retentionMs);
  const residuals = new ResidualService(repo, providers, logger);
  const folders = new FolderService(repo);
  const stats = new StatsService(repo);
  const reconciles = new ReconcileService(repo, providers, logger);

  const ctx: ServiceContext = {
    config,
    logger,
    repo,
    auth,
    providers,
    uploads,
    sync,
    images,
    imageRepair,
    deletions,
    folderDeletions,
    residuals,
    folders,
    stats,
    reconciles,
    tracker,
  };

  // 5. HTTP 服务
  const app = await buildApp(ctx);

  const shutdown = async (signal: string): Promise<void> => {
    logger.info(`收到 ${signal}，正在关闭...`);
    await app.close();
    await conn.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ host: config.host, port: config.port });
  logger.info(`服务已启动: http://${config.host}:${config.port}`);
}

main().catch((e) => {
  console.error('启动失败:', e instanceof Error ? e.message : e);
  process.exit(1);
});
