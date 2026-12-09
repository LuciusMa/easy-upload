import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceContext } from '../context.js';
import { ok } from '../shared/response.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

export function registerSyncRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  // 触发手动同步：对齐远程文件与本地索引，并自动修复失效链接
  app.post('/api/sync/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const result = await ctx.sync.sync(id);
    const message =
      result.status === 'completed'
        ? result.warning
          ? '同步完成（已跳过移除本地记录）'
          : '同步完成'
        : '同步失败';
    return ok(result, message);
  });

  // 同步日志
  app.get('/api/sync/:id/logs', async (request) => {
    const { id } = idParam.parse(request.params);
    return ok(await ctx.sync.recentLogs(id, 20));
  });
}
