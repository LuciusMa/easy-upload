import type { IRepository } from '../../domain/IRepository.js';
import type { DbConnection } from './connection.js';
import { SqliteRepository } from './SqliteRepository.js';

/**
 * 持久化实现工厂。
 *
 * 业务层只依赖 IRepository，不感知具体数据库。
 * 未来接入新数据库时，只需：
 * 1. 新增一个实现 IRepository 的 Repository；
 * 2. 在这里增加对应分支；
 * 3. 在 connection.ts 增加连接创建分支。
 * Service / Route 层无需修改。
 */
export function createRepository(conn: DbConnection): IRepository {
  switch (conn.driver) {
    case 'sqlite':
      return new SqliteRepository(conn.sqlite);
    default: {
      const exhaustive: never = conn.driver;
      throw new Error(`不支持的数据库驱动: ${String(exhaustive)}`);
    }
  }
}
