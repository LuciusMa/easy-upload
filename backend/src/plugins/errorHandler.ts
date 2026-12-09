import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { ZodError } from 'zod';
import { AppError, ErrorCode } from '../shared/errors.js';
import { fail } from '../shared/response.js';
import type { Logger } from '../shared/logger.js';

/** 全局错误处理：AppError → 对应状态码；ZodError → 400；其他 → 500 */
export function registerErrorHandler(app: FastifyInstance, logger: Logger): void {
  app.setErrorHandler((error: Error, request: FastifyRequest, reply: FastifyReply) => {
    if (error instanceof AppError) {
      void reply.status(error.statusCode).send(fail(error.code, error.message));
      return;
    }
    if (error instanceof ZodError) {
      const detail = error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ');
      void reply.status(400).send(fail(ErrorCode.VALIDATION_ERROR, `参数校验失败: ${detail}`));
      return;
    }
    // Fastify 内建错误（如 multipart 限制）
    const fastifyErr = error as { statusCode?: number; code?: string };
    if (fastifyErr.statusCode && fastifyErr.statusCode < 500) {
      void reply.status(fastifyErr.statusCode).send(fail(ErrorCode.VALIDATION_ERROR, error.message));
      return;
    }
    logger.error('未处理异常', {
      url: request.url,
      method: request.method,
      error: error.message,
      stack: error.stack,
    });
    void reply.status(500).send(fail(ErrorCode.INTERNAL_ERROR, '服务器内部错误'));
  });
}
