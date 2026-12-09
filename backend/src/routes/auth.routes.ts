import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceContext } from '../context.js';
import { ok } from '../shared/response.js';
import { MIN_PASSWORD_LENGTH } from '../shared/security.js';

const initSchema = z.object({
  username: z.string().min(2).max(50),
  password: z.string().min(MIN_PASSWORD_LENGTH).max(128),
});

const loginSchema = z.object({
  username: z.string().min(1),
  password: z.string().min(1),
});

const changePasswordSchema = z.object({
  oldPassword: z.string().min(1),
  newPassword: z.string().min(MIN_PASSWORD_LENGTH).max(128),
});

export function registerAuthRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  // 系统状态：是否初始化、是否启用认证
  app.get('/api/auth/status', async () => {
    const initialized = ctx.config.authEnabled ? await ctx.auth.isInitialized() : true;
    return ok({
      authEnabled: ctx.config.authEnabled,
      initialized,
      deployMode: ctx.config.deployMode,
    });
  });

  // 初始化：设置管理员账号（仅一次）
  app.post('/api/auth/initialize', async (request) => {
    const body = initSchema.parse(request.body);
    await ctx.auth.initialize(body.username, body.password);
    return ok(null, '初始化成功');
  });

  // 登录
  app.post('/api/auth/login', async (request) => {
    const body = loginSchema.parse(request.body);
    const result = await ctx.auth.login(body.username, body.password);
    return ok(result);
  });

  // 当前用户
  app.get('/api/auth/me', async (request) => {
    return ok({
      username: request.user?.username ?? 'desktop',
      mustChangePassword: request.user?.mustChangePassword ?? false,
    });
  });

  // 修改密码
  app.post('/api/auth/change-password', async (request) => {
    const body = changePasswordSchema.parse(request.body);
    const result = await ctx.auth.changePassword(
      request.user!.userId,
      body.oldPassword,
      body.newPassword,
    );
    return ok(result, '密码已修改');
  });
}
