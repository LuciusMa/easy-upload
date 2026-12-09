import type Database from 'better-sqlite3';
import type { IRepository } from '../../../domain/IRepository.js';
import type { UserRecord } from '../../../domain/entities.js';
import { handleDbError } from './helpers.js';
import { sqliteNow } from '../../../shared/time.js';

/** users 聚合的 SQLite 实现 */
export function createUserRepository(db: Database.Database): IRepository['user'] {
  const repo: IRepository['user'] = {
    create: async (
      username: string,
      passwordHash: string,
      mustChangePassword = false,
    ): Promise<UserRecord> => {
      try {
        const stmt = db.prepare(
          'INSERT INTO users (username, password_hash, must_change_password) VALUES (?, ?, ?)',
        );
        const info = stmt.run(username, passwordHash, mustChangePassword ? 1 : 0);
        return (await repo.findById(Number(info.lastInsertRowid)))!;
      } catch (e) {
        handleDbError(e);
      }
    },

    findByUsername: async (username: string): Promise<UserRecord | null> => {
      const row = db.prepare('SELECT * FROM users WHERE username = ?').get(username) as
        | UserRecord
        | undefined;
      return row ?? null;
    },

    findById: async (id: number): Promise<UserRecord | null> => {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRecord | undefined;
      return row ?? null;
    },

    count: async (): Promise<number> => {
      const row = db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
      return row.c;
    },

    updatePassword: async (id: number, passwordHash: string): Promise<void> => {
      try {
        db.prepare(
          'UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?',
        ).run(passwordHash, sqliteNow(), id);
      } catch (e) {
        handleDbError(e);
      }
    },
  };

  return repo;
}
