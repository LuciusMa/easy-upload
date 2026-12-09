import type { AppConfig } from './config/index.js';
import type { Logger } from './shared/logger.js';
import type { IRepository } from './domain/IRepository.js';
import type { AuthService } from './services/AuthService.js';
import type { ProviderService } from './services/ProviderService.js';
import type { UploadService } from './services/UploadService.js';
import type { SyncService } from './services/SyncService.js';
import type { ImageService } from './services/ImageService.js';
import type { ImageRepairService } from './services/ImageRepairService.js';
import type { DeletionService } from './services/DeletionService.js';
import type { FolderDeletionService } from './services/FolderDeletionService.js';
import type { ResidualService } from './services/ResidualService.js';
import type { FolderService } from './services/FolderService.js';
import type { StatsService } from './services/StatsService.js';
import type { ReconcileService } from './services/ReconcileService.js';
import type { ProgressTracker } from './services/ProgressTracker.js';

/** 应用级服务上下文，注入到各路由 */
export interface ServiceContext {
  config: AppConfig;
  logger: Logger;
  repo: IRepository;
  auth: AuthService;
  providers: ProviderService;
  uploads: UploadService;
  sync: SyncService;
  images: ImageService;
  imageRepair: ImageRepairService;
  deletions: DeletionService;
  folderDeletions: FolderDeletionService;
  residuals: ResidualService;
  folders: FolderService;
  stats: StatsService;
  reconciles: ReconcileService;
  tracker: ProgressTracker;
}
