import type { FastifyInstance } from 'fastify';
import type { ServiceContext } from '../context.js';
import { fail } from '../shared/response.js';
import { ErrorCode } from '../shared/errors.js';

interface WsQuery {
  taskId?: string;
  token?: string;
}

/**
 * WebSocket 进度推送：/ws/progress?taskId=<batchId>&token=<jwt>
 * 桌面模式（AUTH_ENABLED=false）跳过 token 校验。
 */
export function registerProgressWs(app: FastifyInstance, ctx: ServiceContext): void {
  app.get('/ws/progress', { websocket: true }, (socket, request) => {
    const query = request.query as WsQuery;
    const { taskId, token } = query;

    if (!taskId) {
      socket.close(4000, 'missing taskId');
      return;
    }

    if (ctx.config.authEnabled) {
      if (!token) {
        socket.close(4001, 'missing token');
        return;
      }
      try {
        const user = ctx.auth.verify(token);
        if (user.mustChangePassword) {
          socket.close(4003, 'password change required');
          return;
        }
      } catch {
        socket.close(4003, 'invalid token');
        return;
      }
    }

    const unsubscribe = ctx.tracker.subscribe(taskId, (event) => {
      try {
        socket.send(JSON.stringify(event));
      } catch {
        // 连接已关闭
      }
    });

    // 订阅成功通知
    socket.send(JSON.stringify({ type: 'subscribed', batchId: taskId, code: 0 }));

    socket.on('message', (raw: Buffer) => {
      // 心跳
      if (raw.toString() === 'ping') {
        socket.send(JSON.stringify({ type: 'pong' }));
      }
    });

    socket.on('close', () => {
      unsubscribe();
    });

    socket.on('error', () => {
      unsubscribe();
    });
  });
}

/** 404 兜底 */
export function registerNotFound(app: FastifyInstance): void {
  app.setNotFoundHandler((_request, reply) => {
    void reply.status(404).send(fail(ErrorCode.NOT_FOUND, '接口不存在'));
  });
}
