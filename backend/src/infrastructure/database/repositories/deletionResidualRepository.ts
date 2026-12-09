import type Database from 'better-sqlite3';
import type {
  CreateDeletionResidualDTO,
  DeletionResidualFilter,
  IRepository,
} from '../../../domain/IRepository.js';
import type { DeletionResidualRecord } from '../../../domain/entities.js';
import { handleDbError } from './helpers.js';
import { sqliteNow } from '../../../shared/time.js';

function buildResidualWhere(filter: DeletionResidualFilter): { where: string; values: unknown[] } {
  const conditions: string[] = [];
  const values: unknown[] = [];
  if (filter.providerConfigId !== undefined) {
    conditions.push('provider_config_id = ?');
    values.push(filter.providerConfigId);
  }
  if (filter.status !== undefined) {
    conditions.push('status = ?');
    values.push(filter.status);
  }
  return {
    where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    values,
  };
}

/** deletion_residuals 聚合的 SQLite 实现 */
export function createDeletionResidualRepository(
  db: Database.Database,
): IRepository['deletionResidual'] {
  return {
    upsert: async (data: CreateDeletionResidualDTO): Promise<DeletionResidualRecord> => {
      try {
        const now = sqliteNow();
        db.prepare(
          `INSERT INTO deletion_residuals (
            provider_config_id, image_id, original_name, original_remote_key, remote_key,
            file_type, error_message, attempts, last_attempt_at, status, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 'pending', ?, ?)
          ON CONFLICT(provider_config_id, remote_key) DO UPDATE SET
            image_id = excluded.image_id,
            original_name = excluded.original_name,
            original_remote_key = excluded.original_remote_key,
            file_type = excluded.file_type,
            error_message = excluded.error_message,
            attempts = deletion_residuals.attempts + 1,
            last_attempt_at = excluded.last_attempt_at,
            status = 'pending',
            resolved_at = NULL,
            updated_at = excluded.updated_at`,
        ).run(
          data.provider_config_id,
          data.image_id,
          data.original_name,
          data.original_remote_key,
          data.remote_key,
          data.file_type,
          data.error_message,
          now,
          now,
          now,
        );
        return db
          .prepare('SELECT * FROM deletion_residuals WHERE provider_config_id = ? AND remote_key = ?')
          .get(data.provider_config_id, data.remote_key) as DeletionResidualRecord;
      } catch (e) {
        handleDbError(e);
      }
    },

    findById: async (id: number): Promise<DeletionResidualRecord | null> => {
      const row = db
        .prepare('SELECT * FROM deletion_residuals WHERE id = ?')
        .get(id) as DeletionResidualRecord | undefined;
      return row ?? null;
    },

    findAll: async (filter: DeletionResidualFilter): Promise<DeletionResidualRecord[]> => {
      const { where, values } = buildResidualWhere(filter);
      const limit = filter.limit ?? 100;
      const offset = filter.offset ?? 0;
      return db
        .prepare(`SELECT * FROM deletion_residuals ${where} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`)
        .all(...values, limit, offset) as DeletionResidualRecord[];
    },

    count: async (filter: DeletionResidualFilter): Promise<number> => {
      const { where, values } = buildResidualWhere(filter);
      const row = db
        .prepare(`SELECT COUNT(*) AS c FROM deletion_residuals ${where}`)
        .get(...values) as { c: number };
      return row.c;
    },

    markResolved: async (id: number): Promise<void> => {
      try {
        db.prepare(
          `UPDATE deletion_residuals
           SET status = 'resolved', resolved_at = ?, updated_at = ?
           WHERE id = ?`,
        ).run(sqliteNow(), sqliteNow(), id);
      } catch (e) {
        handleDbError(e);
      }
    },

    markFailed: async (id: number, errorMessage: string): Promise<void> => {
      try {
        const now = sqliteNow();
        db.prepare(
          `UPDATE deletion_residuals
           SET status = 'pending', error_message = ?, attempts = attempts + 1,
               last_attempt_at = ?, updated_at = ?
           WHERE id = ?`,
        ).run(errorMessage, now, now, id);
      } catch (e) {
        handleDbError(e);
      }
    },
  };
}
