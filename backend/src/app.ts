import Fastify from 'fastify';
import cors from '@fastify/cors';
import multipart from '@fastify/multipart';
import rateLimit from '@fastify/rate-limit';
import websocket from '@fastify/websocket';
import type { ServiceContext } from './context.js';
import { registerErrorHandler } from './plugins/errorHandler.js';
import { createAuthHook } from './plugins/auth.js';
import { registerAuthRoutes } from './routes/auth.routes.js';
import { registerProviderRoutes } from './routes/provider.routes.js';
import { registerUploadRoutes } from './routes/upload.routes.js';
import { registerImageRoutes } from './routes/image.routes.js';
import { registerFolderRoutes } from './routes/folder.routes.js';
import { registerSyncRoutes } from './routes/sync.routes.js';
import { registerStatsRoutes } from './routes/stats.routes.js';
import { registerReconcileRoutes } from './routes/reconcile.routes.js';
import { registerNotFound, registerProgressWs } from './routes/ws.routes.js';
import { ok } from './shared/response.js';

export async function buildApp(ctx: ServiceContext) {
  const app = Fastify({
    logger: false, // 使用自有 winston
    // 仅服务端部署（通常位于反向代理后）信任 X-Forwarded-*；桌面端本地直连不信任
    trustProxy: ctx.config.deployMode === 'server',
  });

  // desktop 模式：允许任意 Origin（WKWebView 的 tauri://localhost 等自定义协议）
  // server 模式：CORS_ORIGINS 环境变量配置；生产环境未配置时拒绝跨域，开发环境放行便于调试
  const fallbackOrigin = ctx.config.nodeEnv !== 'production';
  const corsOrigin =
    ctx.config.deployMode === 'desktop'
      ? true
      : ctx.config.corsOrigins.length > 0
        ? ctx.config.corsOrigins
        : fallbackOrigin;

  await app.register(cors, {
    // 使用函数形式：确保 Access-Control-Allow-Origin 一定返回（@fastify/cors v9 对 true 的 reflect 有 bug）
    origin: (origin, cb) => {
      // 无 Origin（curl 等工具请求）直接放行
      if (!origin) return cb(null, true);
      cb(null, corsOrigin);
    },
    credentials: false,
    preflightContinue: false,
  });

  await app.register(multipart, {
    limits: {
      fileSize: ctx.config.upload.maxFileSizeMB * 1024 * 1024,
      files: ctx.config.upload.maxFilesPerRequest + 5,
    },
  });

  await app.register(rateLimit, {
    max: ctx.config.rateLimit.max,
    timeWindow: ctx.config.rateLimit.timeWindow,
  });

  await app.register(websocket);

  registerErrorHandler(app, ctx.logger);
  app.addHook('onRequest', createAuthHook(ctx.auth, ctx.config.authEnabled));

  app.get('/health', async () => ok({ status: 'ok', time: new Date().toISOString() }));

  registerAuthRoutes(app, ctx);
  registerProviderRoutes(app, ctx);
  registerUploadRoutes(app, ctx);
  registerImageRoutes(app, ctx);
  registerFolderRoutes(app, ctx);
  registerSyncRoutes(app, ctx);
  registerStatsRoutes(app, ctx);
  registerReconcileRoutes(app, ctx);
  registerProgressWs(app, ctx);
  registerNotFound(app);

  return app;
}
