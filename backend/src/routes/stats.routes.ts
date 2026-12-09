import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceContext } from '../context.js';
import { ok } from '../shared/response.js';

export function registerStatsRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  app.get('/api/stats/overview', async (request) => {
    const q = z
      .object({ providerConfigId: z.coerce.number().int().positive().optional() })
      .parse(request.query ?? {});
    return ok(await ctx.stats.overview(q.providerConfigId));
  });
}
