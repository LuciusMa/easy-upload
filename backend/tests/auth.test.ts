import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AuthService } from '../src/services/AuthService.js';
import { ErrorCode, type AppError } from '../src/shared/errors.js';
import { createTestDb, createTestConfig, type TestDb } from './helpers.js';

describe('AuthService', () => {
  let ctx: TestDb;
  let auth: AuthService;
  const config = createTestConfig();

  beforeEach(async () => {
    ctx = await createTestDb();
    auth = new AuthService(ctx.repo, config);
  });

  afterEach(() => {
    ctx.db.close();
  });

  it('初始化创建首个管理员，密码使用 bcrypt 哈希', async () => {
    expect(await auth.isInitialized()).toBe(false);

    await auth.initialize('admin', 'password123');

    expect(await auth.isInitialized()).toBe(true);
    const user = await ctx.repo.user.findByUsername('admin');
    expect(user).toBeTruthy();
    expect(user!.password_hash).not.toBe('password123');
    expect(user!.password_hash).toMatch(/^\$2[aby]\$/);
  });

  it('已初始化后拒绝重复初始化', async () => {
    await auth.initialize('admin', 'password123');

    await expect(auth.initialize('other', 'password123')).rejects.toMatchObject({
      code: ErrorCode.AUTH_ALREADY_INITIALIZED,
    });
  });

  it('密码少于 8 位时拒绝初始化', async () => {
    await expect(auth.initialize('admin', 'short')).rejects.toMatchObject({
      code: ErrorCode.VALIDATION_ERROR,
    });
    expect(await ctx.repo.user.count()).toBe(0);
  });

  it('登录成功返回可验证的 JWT', async () => {
    await auth.initialize('admin', 'password123');
    const result = await auth.login('admin', 'password123');

    expect(result.username).toBe('admin');
    const payload = auth.verify(result.token);
    expect(payload.username).toBe('admin');
    expect(payload.userId).toBeGreaterThan(0);
  });

  it('用户名或密码错误返回统一凭证错误', async () => {
    await auth.initialize('admin', 'password123');

    await expect(auth.login('admin', 'wrong-password')).rejects.toMatchObject({
      code: ErrorCode.AUTH_INVALID_CREDENTIALS,
    });
    await expect(auth.login('missing', 'password123')).rejects.toMatchObject({
      code: ErrorCode.AUTH_INVALID_CREDENTIALS,
    });
  });

  it('修改密码：原密码错误拒绝，成功后旧密码失效、新密码可登录', async () => {
    await auth.initialize('admin', 'password123');
    const { userId } = auth.verify((await auth.login('admin', 'password123')).token);

    await expect(
      auth.changePassword(userId, 'wrong-old', 'newpassword123'),
    ).rejects.toMatchObject({ code: ErrorCode.AUTH_INVALID_CREDENTIALS });

    await auth.changePassword(userId, 'password123', 'newpassword123');

    await expect(auth.login('admin', 'password123')).rejects.toMatchObject({
      code: ErrorCode.AUTH_INVALID_CREDENTIALS,
    });
    await expect(auth.login('admin', 'newpassword123')).resolves.toHaveProperty('token');
  });

  it('修改密码时新密码过短会被拒绝', async () => {
    await auth.initialize('admin', 'password123');
    const { userId } = auth.verify((await auth.login('admin', 'password123')).token);

    await expect(
      auth.changePassword(userId, 'password123', 'short'),
    ).rejects.toMatchObject({ code: ErrorCode.VALIDATION_ERROR });
  });

  it('使用默认密码初始化时标记必须改密，改密后清除', async () => {
    await auth.initialize('admin', 'admin1234');
    expect((await ctx.repo.user.findByUsername('admin'))!.must_change_password).toBe(1);

    const login = await auth.login('admin', 'admin1234');
    expect(login.mustChangePassword).toBe(true);
    expect(auth.verify(login.token).mustChangePassword).toBe(true);

    const { userId } = auth.verify(login.token);
    const changed = await auth.changePassword(userId, 'admin1234', 'newpass1234');
    expect(auth.verify(changed.token).mustChangePassword).toBe(false);
    expect((await ctx.repo.user.findByUsername('admin'))!.must_change_password).toBe(0);
  });

  it('历史账号仍使用初始密码时，登录也会被要求改密', async () => {
    const hash = await bcrypt.hash('admin1234', 10);
    await ctx.repo.user.create('legacy', hash, false);

    const login = await auth.login('legacy', 'admin1234');

    expect(login.mustChangePassword).toBe(true);
    expect(auth.verify(login.token).mustChangePassword).toBe(true);
  });

  it('无效 token 与过期 token 返回不同错误码', async () => {
    await auth.initialize('admin', 'password123');

    try {
      auth.verify('not-a-jwt');
      throw new Error('应当抛出错误');
    } catch (e) {
      expect((e as AppError).code).toBe(ErrorCode.AUTH_TOKEN_INVALID);
    }

    const expired = jwt.sign(
      { userId: 1, username: 'admin' },
      config.jwtSecret,
      { expiresIn: -1 },
    );
    try {
      auth.verify(expired);
      throw new Error('应当抛出错误');
    } catch (e) {
      expect((e as AppError).code).toBe(ErrorCode.AUTH_TOKEN_EXPIRED);
    }
  });
});
