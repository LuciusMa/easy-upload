import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServiceContext } from '../context.js';
import { ok } from '../shared/response.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });

const githubSettings = z.object({
  owner: z.string().min(1),
  repo: z.string().min(1),
  branch: z.string().default('main'),
  remoteDir: z.string().optional(),
  cdnType: z.enum(['raw', 'jsdelivr', 'custom']).default('jsdelivr'),
  customDomain: z.string().optional(),
  namingStrategy: z.enum(['keep', 'timestamp', 'hash']).optional(),
  conflictStrategy: z.enum(['rename', 'skip', 'overwrite']).optional(),
  generateDerivatives: z.boolean().optional(),
});

const r2Settings = z.object({
  bucket: z.string().min(1),
  customDomain: z.string().optional(),
  remoteDir: z.string().optional(),
  namingStrategy: z.enum(['keep', 'timestamp', 'hash']).optional(),
  conflictStrategy: z.enum(['rename', 'skip', 'overwrite']).optional(),
  generateDerivatives: z.boolean().optional(),
});

const createSchema = z.discriminatedUnion('provider_type', [
  z.object({
    provider_type: z.literal('github'),
    name: z.string().min(1).max(100),
    credentials: z.object({ token: z.string().min(1) }),
    settings: githubSettings,
  }),
  z.object({
    provider_type: z.literal('cloudflare_r2'),
    name: z.string().min(1).max(100),
    credentials: z.object({
      accessKeyId: z.string().min(1),
      secretAccessKey: z.string().min(1),
      accountId: z.string().min(1),
    }),
    settings: r2Settings,
  }),
]);

const updateSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  credentials: z.record(z.string(), z.unknown()).optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
  is_active: z.boolean().optional(),
});

export function registerProviderRoutes(app: FastifyInstance, ctx: ServiceContext): void {
  app.get('/api/providers', async () => {
    return ok(await ctx.providers.list());
  });

  app.post('/api/providers', async (request) => {
    const body = createSchema.parse(request.body);
    const created = await ctx.providers.create(body);
    return ok(created, '图床配置已创建');
  });

  app.get('/api/providers/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    return ok(await ctx.providers.get(id));
  });

  app.put('/api/providers/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    const body = updateSchema.parse(request.body);
    return ok(await ctx.providers.update(id, body), '图床配置已更新');
  });

  app.delete('/api/providers/:id', async (request) => {
    const { id } = idParam.parse(request.params);
    await ctx.providers.remove(id);
    return ok(null, '图床配置已删除');
  });

  app.post('/api/providers/:id/test', async (request) => {
    const { id } = idParam.parse(request.params);
    return ok(await ctx.providers.test(id));
  });
}
