import type Database from 'better-sqlite3';
import type { CreateFolderDTO, IRepository } from '../../../domain/IRepository.js';
import type { FolderRecord } from '../../../domain/entities.js';
import { handleDbError } from './helpers.js';
import { sqliteNow } from '../../../shared/time.js';

/** folders 聚合的 SQLite 实现 */
export function createFolderRepository(db: Database.Database): IRepository['folder'] {
  const repo: IRepository['folder'] = {
    create: async (data: CreateFolderDTO): Promise<FolderRecord> => {
      try {
        const stmt = db.prepare(
          'INSERT INTO folders (provider_config_id, parent_id, name, remote_path) VALUES (?, ?, ?, ?)',
        );
        const info = stmt.run(data.provider_config_id, data.parent_id, data.name, data.remote_path);
        return (await repo.findById(Number(info.lastInsertRowid)))!;
      } catch (e) {
        handleDbError(e);
      }
    },

    findById: async (id: number): Promise<FolderRecord | null> => {
      const row = db.prepare('SELECT * FROM folders WHERE id = ?').get(id) as FolderRecord | undefined;
      return row ?? null;
    },

    findByPath: async (providerConfigId: number, remotePath: string): Promise<FolderRecord | null> => {
      const row = db
        .prepare('SELECT * FROM folders WHERE provider_config_id = ? AND remote_path = ?')
        .get(providerConfigId, remotePath) as FolderRecord | undefined;
      return row ?? null;
    },

    findByProvider: async (providerConfigId: number): Promise<FolderRecord[]> => {
      return db
        .prepare('SELECT * FROM folders WHERE provider_config_id = ? ORDER BY remote_path ASC')
        .all(providerConfigId) as FolderRecord[];
    },

    upsertByPath: async (data: CreateFolderDTO): Promise<FolderRecord> => {
      const existing = await repo.findByPath(data.provider_config_id, data.remote_path);
      if (existing) return existing;
      try {
        return await repo.create(data);
      } catch (e) {
        // 并发插入冲突时回读
        const again = await repo.findByPath(data.provider_config_id, data.remote_path);
        if (again) return again;
        throw e;
      }
    },

    updateImageCount: async (id: number, delta: number): Promise<void> => {
      try {
        db.prepare('UPDATE folders SET image_count = MAX(0, image_count + ?), updated_at = ? WHERE id = ?').run(
          delta,
          sqliteNow(),
          id,
        );
      } catch (e) {
        handleDbError(e);
      }
    },

    delete: async (id: number): Promise<void> => {
      try {
        db.prepare('DELETE FROM folders WHERE id = ?').run(id);
      } catch (e) {
        handleDbError(e);
      }
    },
  };

  return repo;
}
