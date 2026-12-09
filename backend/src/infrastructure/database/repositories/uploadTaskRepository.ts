import type Database from 'better-sqlite3';
import type { IRepository } from '../../../domain/IRepository.js';
import type { UploadTaskFileRecord, UploadTaskRecord } from '../../../domain/entities.js';
import { handleDbError } from './helpers.js';
import { sqliteNow } from '../../../shared/time.js';

/** upload_tasks / upload_task_files 聚合的 SQLite 实现 */
export function createUploadTaskRepository(db: Database.Database): IRepository['uploadTask'] {
  return {
    create: async (data): Promise<UploadTaskRecord> => {
      try {
        const stmt = db.prepare(
          `INSERT INTO upload_tasks (provider_config_id, batch_id, status, total_files, started_at)
           VALUES (?, ?, 'pending', ?, ?)`,
        );
        const info = stmt.run(data.provider_config_id, data.batch_id, data.total_files, sqliteNow());
        const row = db.prepare('SELECT * FROM upload_tasks WHERE id = ?').get(info.lastInsertRowid) as UploadTaskRecord;
        return row;
      } catch (e) {
        handleDbError(e);
      }
    },

    findByBatchId: async (batchId: string): Promise<UploadTaskRecord | null> => {
      const row = db.prepare('SELECT * FROM upload_tasks WHERE batch_id = ?').get(batchId) as
        | UploadTaskRecord
        | undefined;
      return row ?? null;
    },

    updateStatus: async (id, status, errorMessage): Promise<void> => {
      try {
        const completedAt = status === 'completed' || status === 'failed' || status === 'cancelled' ? sqliteNow() : null;
        db.prepare(
          'UPDATE upload_tasks SET status = ?, error_message = ?, completed_at = COALESCE(?, completed_at), updated_at = ? WHERE id = ?',
        ).run(status, errorMessage ?? null, completedAt, sqliteNow(), id);
      } catch (e) {
        handleDbError(e);
      }
    },

    incrementCounters: async (id, field): Promise<void> => {
      if (field !== 'completed_files' && field !== 'failed_files') return;
      try {
        db.prepare(`UPDATE upload_tasks SET ${field} = ${field} + 1, updated_at = ? WHERE id = ?`).run(
          sqliteNow(),
          id,
        );
      } catch (e) {
        handleDbError(e);
      }
    },

    addFile: async (data): Promise<UploadTaskFileRecord> => {
      try {
        const stmt = db.prepare(
          `INSERT INTO upload_task_files (task_id, local_path, relative_path, original_name, status)
           VALUES (?, ?, ?, ?, 'pending')`,
        );
        const info = stmt.run(data.task_id, data.local_path, data.relative_path, data.original_name);
        const row = db
          .prepare('SELECT * FROM upload_task_files WHERE id = ?')
          .get(info.lastInsertRowid) as UploadTaskFileRecord;
        return row;
      } catch (e) {
        handleDbError(e);
      }
    },

    updateFile: async (id, data): Promise<void> => {
      const allowed = ['status', 'progress', 'error_message', 'image_id'] as const;
      const fields: string[] = [];
      const values: unknown[] = [];
      for (const key of allowed) {
        if (data[key] !== undefined) {
          fields.push(`${key} = ?`);
          values.push(data[key]);
        }
      }
      if (fields.length === 0) return;
      fields.push('updated_at = ?');
      values.push(sqliteNow(), id);
      try {
        db.prepare(`UPDATE upload_task_files SET ${fields.join(', ')} WHERE id = ?`).run(...values);
      } catch (e) {
        handleDbError(e);
      }
    },

    listFiles: async (taskId: number): Promise<UploadTaskFileRecord[]> => {
      return db
        .prepare('SELECT * FROM upload_task_files WHERE task_id = ? ORDER BY id ASC')
        .all(taskId) as UploadTaskFileRecord[];
    },
  };
}
