import { AppError, ErrorCode } from '../../../shared/errors.js';

/** 把底层数据库异常包装成统一的业务错误 */
export function handleDbError(e: unknown): never {
  throw new AppError(ErrorCode.DB_ERROR, `数据库操作失败: ${(e as Error).message}`, 500);
}
