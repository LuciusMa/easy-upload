import type Database from 'better-sqlite3';
import type { IRepository } from '../../domain/IRepository.js';
import { createProviderRepository } from './repositories/providerRepository.js';
import { createImageRepository } from './repositories/imageRepository.js';
import { createFolderRepository } from './repositories/folderRepository.js';
import { createSyncLogRepository } from './repositories/syncLogRepository.js';
import { createUploadTaskRepository } from './repositories/uploadTaskRepository.js';
import { createUserRepository } from './repositories/userRepository.js';
import { createDeletionResidualRepository } from './repositories/deletionResidualRepository.js';

/**
 * SQLite 仓储实现。
 * 按聚合拆分到 repositories/ 下的独立文件，这里只负责组装，保持 IRepository 的统一入口。
 * - 时间存 ISO 字符串（datetime('now') 生成 UTC）
 * - updated_at 应用层维护
 * - better-sqlite3 为同步 API，方法包成 async 以符合接口
 */
export class SqliteRepository implements IRepository {
  readonly provider: IRepository['provider'];
  readonly image: IRepository['image'];
  readonly folder: IRepository['folder'];
  readonly syncLog: IRepository['syncLog'];
  readonly uploadTask: IRepository['uploadTask'];
  readonly user: IRepository['user'];
  readonly deletionResidual: IRepository['deletionResidual'];

  constructor(db: Database.Database) {
    this.provider = createProviderRepository(db);
    this.image = createImageRepository(db);
    this.folder = createFolderRepository(db);
    this.syncLog = createSyncLogRepository(db);
    this.uploadTask = createUploadTaskRepository(db);
    this.user = createUserRepository(db);
    this.deletionResidual = createDeletionResidualRepository(db);
  }
}
