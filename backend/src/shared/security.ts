/** 密码最小长度（路由校验与服务层校验共用，避免多处硬编码漂移） */
export const MIN_PASSWORD_LENGTH = 8;

/** 已知的初始管理员密码：使用该密码初始化时，登录后必须先修改密码 */
export const DEFAULT_ADMIN_PASSWORD = 'admin1234';
