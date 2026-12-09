import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRepository } from '../src/infrastructure/database/repositoryFactory.js';
import type { DbConnection } from '../src/infrastructure/database/connection.js';
import { createTestDb, type TestDb } from './helpers.js';

describe('createRepository 持久化工厂', () => {
  let ctx: TestDb;

  beforeEach(async () => {
    ctx = await createTestDb();
  });

  afterEach(() => {
    ctx.db.close();
  });

  it('SQLite 连接返回可用的 IRepository', async () => {
    const repo = createRepository(ctx.conn);

    const provider = await repo.provider.create({
      provider_type: 'github',
      name: 'factory-test',
      credentials_encrypted: '{}',
      settings_json: '{}',
    });

    expect(provider.id).toBeGreaterThan(0);
    await expect(repo.provider.findById(provider.id)).resolves.toMatchObject({
      name: 'factory-test',
    });
    await expect(repo.image.count({ providerConfigId: provider.id })).resolves.toBe(0);
  });

  it('未知数据库驱动直接报错，避免静默落到 SQLite', () => {
    const unknown = { driver: 'postgres' } as unknown as DbConnection;
    expect(() => createRepository(unknown)).toThrow(/不支持的数据库驱动/);
  });
});
