import type Database from 'better-sqlite3';
import type { CreateProviderDTO, IRepository } from '../../../domain/IRepository.js';
import type { ProviderConfigRecord } from '../../../domain/entities.js';
import { handleDbError } from './helpers.js';
import { sqliteNow } from '../../../shared/time.js';

/** provider_configs 聚合的 SQLite 实现 */
export function createProviderRepository(db: Database.Database): IRepository['provider'] {
  const repo: IRepository['provider'] = {
    create: async (data: CreateProviderDTO): Promise<ProviderConfigRecord> => {
      try {
        const stmt = db.prepare(
          `INSERT INTO provider_configs (provider_type, name, credentials_encrypted, settings_json)
           VALUES (?, ?, ?, ?)`,
        );
        const info = stmt.run(data.provider_type, data.name, data.credentials_encrypted, data.settings_json);
        return (await repo.findById(Number(info.lastInsertRowid)))!;
      } catch (e) {
        handleDbError(e);
      }
    },

    findById: async (id: number): Promise<ProviderConfigRecord | null> => {
      const row = db.prepare('SELECT * FROM provider_configs WHERE id = ?').get(id) as
        | ProviderConfigRecord
        | undefined;
      return row ?? null;
    },

    findAll: async (onlyActive = false): Promise<ProviderConfigRecord[]> => {
      const sql = onlyActive
        ? 'SELECT * FROM provider_configs WHERE is_active = 1 ORDER BY id ASC'
        : 'SELECT * FROM provider_configs ORDER BY id ASC';
      return db.prepare(sql).all() as ProviderConfigRecord[];
    },

    update: async (id, data): Promise<void> => {
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of ['name', 'credentials_encrypted', 'settings_json', 'is_active'] as const) {
        if (data[key] !== undefined) {
          fields.push(`${key} = ?`);
          values.push(data[key]);
        }
      }
      if (fields.length === 0) return;
      fields.push('updated_at = ?');
      values.push(sqliteNow(), id);
      try {
        db.prepare(`UPDATE provider_configs SET ${fields.join(', ')} WHERE id = ?`).run(...values);
      } catch (e) {
        handleDbError(e);
      }
    },

    delete: async (id: number): Promise<void> => {
      try {
        db.prepare('DELETE FROM provider_configs WHERE id = ?').run(id);
      } catch (e) {
        handleDbError(e);
      }
    },
  };

  return repo;
}
