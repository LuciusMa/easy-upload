import type Database from 'better-sqlite3';
import type { IRepository } from '../../../domain/IRepository.js';
import type { SyncLogRecord } from '../../../domain/entities.js';
import { handleDbError } from './helpers.js';
import { sqliteNow } from '../../../shared/time.js';

/** sync_logs 聚合的 SQLite 实现 */
export function createSyncLogRepository(db: Database.Database): IRepository['syncLog'] {
  return {
    create: async (data): Promise<SyncLogRecord> => {
      try {
        const stmt = db.prepare(
          `INSERT INTO sync_logs (provider_config_id, provider_type, sync_type, status, started_at)
           VALUES (?, ?, ?, 'running', ?)`,
        );
        const info = stmt.run(data.provider_config_id, data.provider_type, data.sync_type, sqliteNow());
        const row = db.prepare('SELECT * FROM sync_logs WHERE id = ?').get(info.lastInsertRowid) as SyncLogRecord;
        return row;
      } catch (e) {
        handleDbError(e);
      }
    },

    finish: async (id, result): Promise<void> => {
      try {
        db.prepare(
          `UPDATE sync_logs SET status = ?, error_message = ?, warning_message = ?, objects_added = ?,
           objects_updated = ?, objects_removed = ?, completed_at = ? WHERE id = ?`,
        ).run(
          result.status,
          result.error_message ?? null,
          result.warning_message ?? null,
          result.objects_added,
          result.objects_updated,
          result.objects_removed,
          sqliteNow(),
          id,
        );
      } catch (e) {
        handleDbError(e);
      }
    },

    findRecent: async (providerConfigId: number, limit: number): Promise<SyncLogRecord[]> => {
      return db
        .prepare('SELECT * FROM sync_logs WHERE provider_config_id = ? ORDER BY started_at DESC LIMIT ?')
        .all(providerConfigId, limit) as SyncLogRecord[];
    },

    markInterrupted: async (message: string): Promise<number> => {
      try {
        const info = db
          .prepare(
            `UPDATE sync_logs SET status = 'failed', error_message = ?, completed_at = ?
             WHERE status = 'running'`,
          )
          .run(message, sqliteNow());
        return info.changes;
      } catch (e) {
        handleDbError(e);
      }
    },
  };
}
