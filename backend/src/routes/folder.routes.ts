import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceContext } from '../context.js';
import { ok } from '../shared/response.js';

const providerQuery = z.object({ providerConfigId: z.coerce.number().int().positive() });
const idParam = z.object({ id: z.coerce.number().int().positive() });
const taskIdParam = z.object({ taskId: z.string().min(1) });

export function registerFolderRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  app.get('/api/folders/tree', async (request) => {
    const { providerConfigId } = providerQuery.parse(request.query);
    return ok(await ctx.folders.tree(providerConfigId));
  });

  app.get('/api/folders', async (request) => {
    const { providerConfigId } = providerQuery.parse(request.query);
    return ok(await ctx.folders.list(providerConfigId));
  });

  // 删除文件夹 = 后台物理删除文件夹（含子文件夹）内全部图片并移除文件夹记录
  app.post('/api/folders/:id/deletion-tasks', async (request) => {
    const { id } = idParam.parse(request.params);
    return ok(await ctx.folderDeletions.startFolderRemoval(id), '删除任务已创建');
  });

  // 轮询文件夹删除任务进度
  app.get('/api/folder-deletion-tasks/:taskId', async (request) => {
    const { taskId } = taskIdParam.parse(request.params);
    return ok(ctx.folderDeletions.getFolderDeletionTask(taskId));
  });
}
