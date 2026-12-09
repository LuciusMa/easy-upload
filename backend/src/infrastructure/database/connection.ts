import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import type { AppConfig } from '../../config/index.js';
import type { Logger } from '../../shared/logger.js';
import { SQLITE_DDL, SCHEMA_VERSION } from './schema.js';

/**
 * 数据库连接抽象。
 *
 * 当前只提供 SQLite 实现。未来接入其他数据库时：
 * 1. 在这里新增 DbConnection 变体与连接创建分支；
 * 2. 新增一个实现 IRepository 的 Repository；
 * 3. 在 repositoryFactory.ts 中增加对应分支。
 *
 * 业务层只依赖 IRepository，不直接使用本模块。
 */
export type DbDriver = 'sqlite';

export interface DbConnection {
  driver: DbDriver;
  sqlite: Database.Database;
  close(): Promise<void>;
}

export function createConnection(config: AppConfig, logger: Logger): DbConnection {
  const dbPath = config.db.path;
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  logger.info('SQLite 已连接', { path: dbPath });
  return {
    driver: 'sqlite',
    sqlite,
    async close() {
      sqlite.close();
    },
  };
}

/**
 * 版本增量迁移：v3 加 variants_generated 列，v4 建 deletion_residuals 表，
 * v5/v6 加 variant_details 列，v7 移除软删除字段与相关索引，v8 加同步警告字段，
 * v9 加 users.must_change_password（初始密码强制修改标记）。
 */
const MIGRATIONS: Record<number, (db: Database.Database) => void> = {
  3: (db) => {
    const columnExists = db
      .prepare('PRAGMA table_info(images)')
      .all()
      .some((c) => (c as Record<string, unknown>).name === 'variants_generated');
    if (!columnExists) {
      db.exec('ALTER TABLE images ADD COLUMN variants_generated INTEGER NOT NULL DEFAULT 0');
    }
  },
  4: (db) => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS deletion_residuals (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        provider_config_id INTEGER NOT NULL REFERENCES provider_configs(id) ON DELETE CASCADE,
        image_id INTEGER,
        original_name TEXT NOT NULL,
        original_remote_key TEXT NOT NULL,
        remote_key TEXT NOT NULL,
        file_type TEXT NOT NULL,
        error_message TEXT,
        attempts INTEGER NOT NULL DEFAULT 1,
        last_attempt_at TEXT,
        status TEXT NOT NULL DEFAULT 'pending',
        resolved_at TEXT,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (provider_config_id, remote_key)
      );
      CREATE INDEX IF NOT EXISTS idx_residuals_status
        ON deletion_residuals(provider_config_id, status);
    `);
  },
  5: (db) => {
    ensureVariantDetailsColumn(db);
  },
  // v6：修复「版本已标记为 5 但列未创建」的历史库（v5 迁移函数缺失时被空跑并盖章）
  6: (db) => {
    ensureVariantDetailsColumn(db);
  },
  // v7：彻底移除回收站残留（deleted / deleted_at 列与相关索引）
  7: (db) => {
    removeSoftDeleteColumns(db);
  },
  // v8：同步日志增加 warning_message（列表骤降等保护触发时的提示，不影响 completed 状态）
  8: (db) => {
    const columnExists = db
      .prepare('PRAGMA table_info(sync_logs)')
      .all()
      .some((c) => (c as Record<string, unknown>).name === 'warning_message');
    if (!columnExists) {
      db.exec('ALTER TABLE sync_logs ADD COLUMN warning_message TEXT');
    }
  },
  // v9：用户表增加「必须修改初始密码」标记
  9: (db) => {
    const columnExists = db
      .prepare('PRAGMA table_info(users)')
      .all()
      .some((c) => (c as Record<string, unknown>).name === 'must_change_password');
    if (!columnExists) {
      db.exec(
        'ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0',
      );
    }
  },
};

function ensureVariantDetailsColumn(db: Database.Database): void {
  const columnExists = db
    .prepare('PRAGMA table_info(images)')
    .all()
    .some((c) => (c as Record<string, unknown>).name === 'variant_details');
  if (!columnExists) {
    db.exec("ALTER TABLE images ADD COLUMN variant_details TEXT NOT NULL DEFAULT '[]'");
  }
}

/**
 * v7：删除历史软删数据与字段。
 * 历史软删行本就是用户删除过的图片，远端文件当年未被删除；
 * 清掉后下一次同步会按远端真实情况重新入库，符合「本地索引 = 远端镜像」的语义。
 */
function removeSoftDeleteColumns(db: Database.Database): void {
  const columns = db
    .prepare('PRAGMA table_info(images)')
    .all()
    .map((c) => (c as Record<string, unknown>).name as string);
  if (!columns.includes('deleted')) return;
  db.exec(`
    DELETE FROM images WHERE deleted = 1;
    DROP INDEX IF EXISTS idx_images_provider;
    DROP INDEX IF EXISTS idx_images_folder;
    ALTER TABLE images DROP COLUMN deleted;
    ALTER TABLE images DROP COLUMN deleted_at;
    CREATE INDEX IF NOT EXISTS idx_images_provider ON images(provider_config_id);
    CREATE INDEX IF NOT EXISTS idx_images_folder ON images(folder_id);
  `);
}

/**
 * 启动时执行迁移：若 schema_migrations 为空则一体化建表并写入当前版本。
 * 若版本号落后于 SCHEMA_VERSION，依次执行增量迁移。
 */
export async function runMigrations(conn: DbConnection, logger: Logger): Promise<void> {
  const db = conn.sqlite;
  const statements = SQLITE_DDL.split(';')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // 1. 先确保所有 DDL 已建立（包括 schema_migrations 表）
  for (const stmt of statements) {
    db.exec(stmt);
  }
  // 2. 再查版本号
  const currentVersion =
    (db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get() as
      | { v: number | null }
      | undefined)?.v ?? null;

  if (currentVersion === null) {
    // 全新库（DDL 已建全）或 schema_migrations 被清空：执行所有已定义的幂等迁移后再标记
    const migrate = db.transaction(() => {
      for (const v of Object.keys(MIGRATIONS).map(Number).sort((a, b) => a - b)) {
        MIGRATIONS[v]!(db);
      }
      db.prepare('INSERT INTO schema_migrations (version) VALUES (?)').run(SCHEMA_VERSION);
    });
    migrate();
    logger.info('数据库初始化完成', { schemaVersion: SCHEMA_VERSION });
  } else if (currentVersion < SCHEMA_VERSION) {
    // 增量迁移
    const migrate = db.transaction(() => {
      for (let v = currentVersion + 1; v <= SCHEMA_VERSION; v++) {
        const fn = MIGRATIONS[v];
        // 缺少实现时直接失败：宁可启动报错，也不能空跑后把版本号盖到最新
        if (!fn) throw new Error(`缺少 schema 迁移 v${v} 的实现`);
        fn(db);
        logger.info('增量迁移已执行', { version: v });
      }
      db.prepare('INSERT OR REPLACE INTO schema_migrations (version) VALUES (?)').run(
        SCHEMA_VERSION,
      );
    });
    migrate();
  }
}
