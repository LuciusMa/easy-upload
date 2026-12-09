import type { FastifyReply, FastifyRequest } from 'fastify';
import type { AuthService, JwtPayload } from '../services/AuthService.js';
import { UnauthorizedError } from '../shared/errors.js';
import { fail } from '../shared/response.js';
import { ErrorCode } from '../shared/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    user?: JwtPayload;
  }
}

/** 无需认证的白名单路径 */
const WHITELIST = new Set([
  '/health',
  '/api/auth/status',
  '/api/auth/initialize',
  '/api/auth/login',
]);

/** 强制改密期间仍允许访问的路径 */
const PASSWORD_CHANGE_ALLOWED = new Set(['/api/auth/me', '/api/auth/change-password']);

/**
 * 认证钩子工厂。
 * AUTH_ENABLED=false（桌面模式）时全部放行。
 */
export function createAuthHook(authService: AuthService, authEnabled: boolean) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!authEnabled) return;
    const path = request.routeOptions.url ?? request.url.split('?')[0] ?? '';
    if (WHITELIST.has(path)) return;
    if (path.startsWith('/ws/')) return; // WebSocket 在升级时单独校验

    const header = request.headers.authorization;
    if (!header?.startsWith('Bearer ')) {
      void reply.status(401).send(fail(ErrorCode.AUTH_UNAUTHORIZED, '缺少登录凭证'));
      return;
    }
    try {
      const user = authService.verify(header.slice(7));
      if (user.mustChangePassword && !PASSWORD_CHANGE_ALLOWED.has(path)) {
        void reply
          .status(403)
          .send(
            fail(ErrorCode.AUTH_PASSWORD_CHANGE_REQUIRED, '请先修改初始密码后再继续操作'),
          );
        return;
      }
      request.user = user;
    } catch (e) {
      if (e instanceof UnauthorizedError) {
        void reply.status(401).send(fail(e.code, e.message));
        return;
      }
      throw e;
    }
  };
}
