/**
 * 统一错误体系。
 * 业务代码抛出 AppError 子类，由全局错误处理器转换为统一响应格式。
 */

export enum ErrorCode {
  // 通用 1xxx
  VALIDATION_ERROR = 1001,
  NOT_FOUND = 1004,
  CONFLICT = 1009,
  INTERNAL_ERROR = 1500,

  // 认证 2xxx
  AUTH_INVALID_CREDENTIALS = 2001,
  AUTH_TOKEN_EXPIRED = 2002,
  AUTH_TOKEN_INVALID = 2003,
  AUTH_UNAUTHORIZED = 2004,
  AUTH_ALREADY_INITIALIZED = 2005,
  AUTH_NOT_INITIALIZED = 2006,
  AUTH_PASSWORD_CHANGE_REQUIRED = 2007,

  // 图床 3xxx
  PROVIDER_NOT_FOUND = 3001,
  PROVIDER_CONFIG_INVALID = 3002,
  PROVIDER_UPLOAD_FAILED = 3003,
  PROVIDER_DELETE_FAILED = 3004,
  PROVIDER_LIST_FAILED = 3005,
  PROVIDER_RATE_LIMITED = 3006,
  PROVIDER_TEST_FAILED = 3007,

  // 上传 4xxx
  UPLOAD_FILE_TOO_LARGE = 4001,
  UPLOAD_UNSUPPORTED_TYPE = 4002,
  UPLOAD_TASK_NOT_FOUND = 4003,
  UPLOAD_PROCESS_FAILED = 4004,

  // 同步 5xxx
  SYNC_IN_PROGRESS = 5001,
  SYNC_FAILED = 5002,

  // 数据库 6xxx
  DB_ERROR = 6001,
}

export class AppError extends Error {
  public readonly code: ErrorCode;
  public readonly statusCode: number;
  public readonly details?: unknown;

  constructor(code: ErrorCode, message: string, statusCode = 500, details?: unknown) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super(ErrorCode.VALIDATION_ERROR, message, 400, details);
  }
}

export class NotFoundError extends AppError {
  constructor(resource: string, id?: string | number) {
    super(ErrorCode.NOT_FOUND, id ? `${resource} 不存在: ${id}` : `${resource} 不存在`, 404);
  }
}

export class ConflictError extends AppError {
  constructor(message: string) {
    super(ErrorCode.CONFLICT, message, 409);
  }
}

export class UnauthorizedError extends AppError {
  constructor(code: ErrorCode = ErrorCode.AUTH_UNAUTHORIZED, message = '未授权，请先登录') {
    super(code, message, 401);
  }
}

export class ProviderError extends AppError {
  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(code, message, 502, details);
  }
}

export class UploadError extends AppError {
  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(code, message, 400, details);
  }
}
