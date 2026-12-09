import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import type { IRepository } from '../domain/IRepository.js';
import type { AppConfig } from '../config/index.js';
import { AppError, ErrorCode, UnauthorizedError } from '../shared/errors.js';
import { MIN_PASSWORD_LENGTH, DEFAULT_ADMIN_PASSWORD } from '../shared/security.js';

export interface JwtPayload {
  userId: number;
  username: string;
  /** true 表示仍使用初始密码，只能访问修改密码相关接口 */
  mustChangePassword?: boolean;
}

/**
 * 认证服务。
 * - 初始化向导设置首个用户（仅允许一次）
 * - bcrypt 校验密码，JWT 签发 7 天
 */
export class AuthService {
  constructor(
    private readonly repo: IRepository,
    private readonly config: AppConfig,
  ) {}

  /** 是否已初始化（存在用户） */
  async isInitialized(): Promise<boolean> {
    return (await this.repo.user.count()) > 0;
  }

  /** 初始化：创建首个用户。已初始化时拒绝。 */
  async initialize(username: string, password: string): Promise<void> {
    if (await this.isInitialized()) {
      throw new AppError(ErrorCode.AUTH_ALREADY_INITIALIZED, '系统已初始化，无法重复设置', 409);
    }
    this.assertPasswordStrength(password);
    const hash = await bcrypt.hash(password, 10);
    // 初始密码是公开的默认值，登录后强制修改
    await this.repo.user.create(username, hash, password === DEFAULT_ADMIN_PASSWORD);
  }

  async login(
    username: string,
    password: string,
  ): Promise<{ token: string; username: string; mustChangePassword: boolean }> {
    const user = await this.repo.user.findByUsername(username);
    if (!user) {
      throw new UnauthorizedError(ErrorCode.AUTH_INVALID_CREDENTIALS, '用户名或密码错误');
    }
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) {
      throw new UnauthorizedError(ErrorCode.AUTH_INVALID_CREDENTIALS, '用户名或密码错误');
    }
    // 数据库标记或输入仍是初始密码时，都要求先改密（覆盖升级前已存在的账号）
    const mustChangePassword =
      user.must_change_password === 1 || password === DEFAULT_ADMIN_PASSWORD;
    return {
      token: this.sign({ userId: user.id, username: user.username, mustChangePassword }),
      username: user.username,
      mustChangePassword,
    };
  }

  async changePassword(
    userId: number,
    oldPassword: string,
    newPassword: string,
  ): Promise<{ token: string }> {
    const user = await this.repo.user.findById(userId);
    if (!user) {
      throw new UnauthorizedError();
    }
    const ok = await bcrypt.compare(oldPassword, user.password_hash);
    if (!ok) {
      throw new UnauthorizedError(ErrorCode.AUTH_INVALID_CREDENTIALS, '原密码错误');
    }
    this.assertPasswordStrength(newPassword);
    await this.repo.user.updatePassword(userId, await bcrypt.hash(newPassword, 10));
    // 改密后重新签发 token，清除强制修改标记
    return {
      token: this.sign({
        userId: user.id,
        username: user.username,
        mustChangePassword: false,
      }),
    };
  }

  sign(payload: JwtPayload): string {
    return jwt.sign(payload, this.config.jwtSecret, { expiresIn: '7d' });
  }

  verify(token: string): JwtPayload {
    try {
      return jwt.verify(token, this.config.jwtSecret) as JwtPayload;
    } catch (e) {
      if ((e as Error).name === 'TokenExpiredError') {
        throw new UnauthorizedError(ErrorCode.AUTH_TOKEN_EXPIRED, '登录已过期，请重新登录');
      }
      throw new UnauthorizedError(ErrorCode.AUTH_TOKEN_INVALID, '登录凭证无效');
    }
  }

  private assertPasswordStrength(password: string): void {
    if (password.length < MIN_PASSWORD_LENGTH) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, `密码长度至少 ${MIN_PASSWORD_LENGTH} 位`, 400);
    }
  }
}
