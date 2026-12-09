import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceContext } from '../context.js';
import { ok } from '../shared/response.js';

const reconcileBody = z.object({
  providerConfigId: z.coerce.number().int().positive(),
  /** 不传表示全库对账；空字符串表示只在 bucket 根作用域对账 */
  folderPath: z.string().optional(),
});

export function registerReconcileRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  app.post('/api/reconcile', async (request) => {
    const { providerConfigId, folderPath } = reconcileBody.parse(request.body);
    return ok(await ctx.reconciles.run(providerConfigId, folderPath));
  });

  // 采纳「疑似历史派生」对象：把远端仍存在的旧变种写回变种明细
  app.post('/api/reconcile/adopt-legacy', async (request) => {
    const { providerConfigId, folderPath } = reconcileBody.parse(request.body);
    return ok(await ctx.reconciles.adoptLegacy(providerConfigId, folderPath));
  });
}
