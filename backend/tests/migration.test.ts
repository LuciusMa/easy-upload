import Database from 'better-sqlite3';
import { describe, it, expect } from 'vitest';
import { runMigrations, type DbConnection } from '../src/infrastructure/database/connection.js';
import { SCHEMA_VERSION } from '../src/infrastructure/database/schema.js';
import { silentLogger } from './helpers.js';

function connFor(db: Database.Database): DbConnection {
  return {
    driver: 'sqlite',
    sqlite: db,
    async close() {
      db.close();
    },
  };
}

describe('runMigrations', () => {
  it('版本号已标记但列缺失时，下一次启动会补齐', async () => {
    const db = new Database(':memory:');
    await runMigrations(connFor(db), silentLogger);

    // 模拟历史故障：版本盖到 5，但 variant_details 实际不存在
    db.exec('ALTER TABLE images DROP COLUMN variant_details');
    db.prepare('DELETE FROM schema_migrations').run();
    db.prepare('INSERT INTO schema_migrations (version) VALUES (5)').run();

    await runMigrations(connFor(db), silentLogger);

    const columns = (db.prepare('PRAGMA table_info(images)').all() as { name: string }[]).map(
      (c) => c.name,
    );
    expect(columns).toContain('variant_details');
    const version = (db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as {
      v: number;
    }).v;
    expect(version).toBe(SCHEMA_VERSION);
  });

  it('v9 为历史 users 表补充 must_change_password 列', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO users (username, password_hash) VALUES ('admin', 'hash');
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO schema_migrations (version) VALUES (8);
    `);

    await runMigrations(connFor(db), silentLogger);

    const columns = (
      db.prepare('PRAGMA table_info(users)').all() as { name: string }[]
    ).map((c) => c.name);
    expect(columns).toContain('must_change_password');
    const user = db
      .prepare('SELECT must_change_password FROM users WHERE username = ?')
      .get('admin') as { must_change_password: number };
    expect(user.must_change_password).toBe(0);
  });

  it('已是最新版本时不重复执行迁移', async () => {
    const db = new Database(':memory:');
    await runMigrations(connFor(db), silentLogger);
    await runMigrations(connFor(db), silentLogger);
    const rows = db.prepare('SELECT COUNT(*) AS c FROM schema_migrations').get() as { c: number };
    expect(rows.c).toBe(1);
  });

  it('v7 移除软删除字段与索引，并清理历史软删行', async () => {
    const db = new Database(':memory:');
    db.exec(`
      CREATE TABLE images (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider_config_id INTEGER NOT NULL,
        folder_id INTEGER,
        original_name TEXT NOT NULL,
        remote_key TEXT NOT NULL,
        preview_remote_key TEXT,
        original_url TEXT NOT NULL,
        preview_url TEXT,
        original_size INTEGER NOT NULL,
        preview_size INTEGER,
        content_type TEXT NOT NULL,
        width INTEGER,
        height INTEGER,
        folder_path TEXT NOT NULL DEFAULT '',
        content_hash TEXT,
        tags TEXT,
        uploaded_at TEXT NOT NULL DEFAULT (datetime('now')),
        last_synced_at TEXT,
        deleted INTEGER NOT NULL DEFAULT 0,
        deleted_at TEXT,
        variants_generated INTEGER NOT NULL DEFAULT 0,
        variant_details TEXT NOT NULL DEFAULT '[]',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (provider_config_id, remote_key)
      );
      CREATE INDEX idx_images_provider ON images(provider_config_id, deleted);
      CREATE INDEX idx_images_folder ON images(folder_id, deleted);
      INSERT INTO images (provider_config_id, original_name, remote_key, original_url, original_size, content_type, deleted)
        VALUES (1, 'live.png', 'live.png', 'https://x/live.png', 1, 'image/png', 0),
               (1, 'gone.png', 'gone.png', 'https://x/gone.png', 1, 'image/png', 1);
      CREATE TABLE schema_migrations (
        version INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      INSERT INTO schema_migrations (version) VALUES (6);
    `);

    await runMigrations(connFor(db), silentLogger);

    const columns = (db.prepare('PRAGMA table_info(images)').all() as { name: string }[]).map(
      (c) => c.name,
    );
    expect(columns).not.toContain('deleted');
    expect(columns).not.toContain('deleted_at');

    const rows = db.prepare('SELECT remote_key FROM images ORDER BY id').all() as {
      remote_key: string;
    }[];
    expect(rows.map((r) => r.remote_key)).toEqual(['live.png']);

    const indexSql = (
      db
        .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND tbl_name = 'images'")
        .all() as { sql: string | null }[]
    )
      .map((r) => r.sql ?? '')
      .join('\n');
    expect(indexSql).not.toContain('deleted');
    expect(indexSql).toContain('idx_images_provider');
    expect(indexSql).toContain('idx_images_folder');
  });
});
