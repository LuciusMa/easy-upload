import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceContext } from '../context.js';
import { ok } from '../shared/response.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const listQuery = z.object({
  providerConfigId: z.coerce.number().int().positive(),
  folderId: z.coerce.number().int().optional(),
  folderPath: z.string().optional(),
  search: z.string().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(50),
});

const residualListQuery = z.object({
  providerConfigId: z.coerce.number().int().positive(),
  status: z.enum(['pending', 'resolved']).optional().default('pending'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(200).default(100),
});

const residualRetryBody = z.object({
  providerConfigId: z.coerce.number().int().positive(),
  ids: z.array(z.coerce.number().int().positive()).optional(),
});

export function registerImageRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  app.get('/api/images', async (request) => {
    const q = listQuery.parse(request.query);
    const result = await ctx.images.list({
      providerConfigId: q.providerConfigId,
      ...(q.folderId !== undefined ? { folderId: q.folderId } : {}),
      ...(q.folderPath !== undefined ? { folderPath: q.folderPath } : {}),
      ...(q.search ? { search: q.search } : {}),
      limit: q.pageSize,
      offset: (q.page - 1) * q.pageSize,
    });
    return ok({ ...result, page: q.page, pageSize: q.pageSize });
  });

  app.get('/api/images/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    return ok(await ctx.images.getById(id));
  });

  // 删除 = 物理删除图床文件（原图 + 变体 + 预览）并移除本地记录
  app.delete('/api/images/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const result = await ctx.deletions.remove(id);
    const message =
      result.residuals.length > 0
        ? `已删除，${result.residuals.length} 个文件残留待清理`
        : '已删除';
    return ok(result, message);
  });

  app.get('/api/deletion-residuals', async (request) => {
    const q = residualListQuery.parse(request.query);
    const result = await ctx.residuals.listResiduals(
      q.providerConfigId,
      q.status,
      q.page,
      q.pageSize,
    );
    return ok(result);
  });

  app.post('/api/deletion-residuals/retry', async (request) => {
    const body = residualRetryBody.parse(request.body ?? {});
    const result = await ctx.residuals.retryResiduals(body.providerConfigId, body.ids);
    return ok(result);
  });

  // 派生文件修复：统计缺失项 → 启动异步任务 → 轮询进度
  const repairQuery = z.object({
    providerConfigId: z.coerce.number().int().positive(),
  });
  const repairBody = z
    .object({
      providerConfigId: z.coerce.number().int().positive(),
      preview: z.boolean().default(false),
      variants: z.boolean().default(false),
      force: z.boolean().default(false),
    })
    .refine((v) => v.preview || v.variants, {
      message: '至少选择一项修复内容',
    });
  const taskIdParam = z.object({ taskId: z.string().min(1) });

  app.get('/api/images/repair-summary', async (request) => {
    const q = repairQuery.parse(request.query);
    return ok(await ctx.imageRepair.repairSummary(q.providerConfigId));
  });

  app.post('/api/images/repair-tasks', async (request) => {
    const body = repairBody.parse(request.body ?? {});
    const task = await ctx.imageRepair.startRepair(body.providerConfigId, {
      preview: body.preview,
      variants: body.variants,
      force: body.force,
    });
    return ok(task, '修复任务已创建');
  });

  app.get('/api/images/repair-tasks/:taskId', async (request) => {
    const { taskId } = taskIdParam.parse(request.params);
    return ok(ctx.imageRepair.getRepairTask(taskId));
  });
}
