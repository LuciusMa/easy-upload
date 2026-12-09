import type Database from 'better-sqlite3';
import type { CreateImageDTO, ImageFilter, IRepository } from '../../../domain/IRepository.js';
import type { ImageRecord } from '../../../domain/entities.js';
import { handleDbError } from './helpers.js';
import { sqliteNow } from '../../../shared/time.js';

function buildImageWhere(filter: ImageFilter): { where: string; values: unknown[] } {
  const conditions: string[] = [];
  const values: unknown[] = [];
  if (filter.providerConfigId !== undefined) {
    conditions.push('provider_config_id = ?');
    values.push(filter.providerConfigId);
  }
  if (filter.folderId !== undefined) {
    if (filter.folderId === null) {
      conditions.push('folder_id IS NULL');
    } else {
      conditions.push('folder_id = ?');
      values.push(filter.folderId);
    }
  }
  if (filter.folderPath !== undefined) {
    conditions.push('folder_path = ?');
    values.push(filter.folderPath);
  }
  if (filter.contentHash !== undefined) {
    conditions.push('content_hash = ?');
    values.push(filter.contentHash);
  }
  if (filter.search) {
    conditions.push('(original_name LIKE ? OR remote_key LIKE ?)');
    const like = `%${filter.search}%`;
    values.push(like, like);
  }
  return {
    where: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    values,
  };
}

/** images 聚合的 SQLite 实现 */
export function createImageRepository(db: Database.Database): IRepository['image'] {
  const repo: IRepository['image'] = {
    create: async (data: CreateImageDTO): Promise<ImageRecord> => {
      try {
        const stmt = db.prepare(
          `INSERT INTO images (
            provider_config_id, folder_id, original_name, remote_key, preview_remote_key,
            original_url, preview_url, original_size, preview_size, content_type,
            width, height, folder_path, content_hash, tags,
            uploaded_at, last_synced_at, variants_generated, variant_details
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        );
        const info = stmt.run(
          data.provider_config_id,
          data.folder_id,
          data.original_name,
          data.remote_key,
          data.preview_remote_key,
          data.original_url,
          data.preview_url,
          data.original_size,
          data.preview_size,
          data.content_type,
          data.width,
          data.height,
          data.folder_path,
          data.content_hash,
          data.tags,
          data.uploaded_at,
          data.last_synced_at,
          data.variants_generated ?? 0,
          data.variant_details ?? '[]',
        );
        return (await repo.findById(Number(info.lastInsertRowid)))!;
      } catch (e) {
        handleDbError(e);
      }
    },

    findById: async (id: number): Promise<ImageRecord | null> => {
      const row = db.prepare('SELECT * FROM images WHERE id = ?').get(id) as ImageRecord | undefined;
      return row ?? null;
    },

    findByRemoteKey: async (providerConfigId: number, remoteKey: string): Promise<ImageRecord | null> => {
      const row = db
        .prepare('SELECT * FROM images WHERE provider_config_id = ? AND remote_key = ?')
        .get(providerConfigId, remoteKey) as ImageRecord | undefined;
      return row ?? null;
    },

    findByContentHash: async (providerConfigId: number, contentHash: string): Promise<ImageRecord | null> => {
      const row = db
        .prepare(
          'SELECT * FROM images WHERE provider_config_id = ? AND content_hash = ? ORDER BY id ASC LIMIT 1',
        )
        .get(providerConfigId, contentHash) as ImageRecord | undefined;
      return row ?? null;
    },

    findAll: async (filter: ImageFilter): Promise<ImageRecord[]> => {
      const { where, values } = buildImageWhere(filter);
      const orderBy = filter.orderBy ?? 'uploaded_at';
      const orderDir = filter.orderDir === 'asc' ? 'ASC' : 'DESC';
      const limit = filter.limit ?? 50;
      const offset = filter.offset ?? 0;
      return db
        .prepare(`SELECT * FROM images ${where} ORDER BY ${orderBy} ${orderDir} LIMIT ? OFFSET ?`)
        .all(...values, limit, offset) as ImageRecord[];
    },

    count: async (filter: ImageFilter): Promise<number> => {
      const { where, values } = buildImageWhere(filter);
      const row = db.prepare(`SELECT COUNT(*) AS c FROM images ${where}`).get(...values) as { c: number };
      return row.c;
    },

    update: async (id: number, data: Partial<ImageRecord>): Promise<void> => {
      const allowed = [
        'folder_id', 'original_name', 'remote_key', 'preview_remote_key', 'original_url',
        'preview_url', 'original_size', 'preview_size', 'content_type', 'width', 'height',
        'folder_path', 'content_hash', 'tags', 'last_synced_at',
        'variants_generated', 'variant_details',
      ] as const;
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
        db.prepare(`UPDATE images SET ${fields.join(', ')} WHERE id = ?`).run(...values);
      } catch (e) {
        handleDbError(e);
      }
    },

    purge: async (id: number): Promise<void> => {
      try {
        db.prepare('DELETE FROM images WHERE id = ?').run(id);
      } catch (e) {
        handleDbError(e);
      }
    },
  };

  return repo;
}
