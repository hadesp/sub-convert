import type { AppBindings } from './bindings';
import type { IUrlRepository } from './db/types';
import { Hono } from 'hono';
import { aiRuleResponse } from './core/ai-rules';
import { corsMiddleware } from './middleware/cors';
import { errorHandler } from './middleware/error';
import { loggerMiddleware } from './middleware/logger';
import { repoMiddleware } from './middleware/repo';
import { requestBudget } from './middleware/request-budget';
import { registerRoutes } from './routes';
import { emptySite404 } from './shared/notFound';

export interface CreateAppOptions {
  repo: IUrlRepository | null;
}

/**
 * 构造跨运行时共享的 Hono 应用实例。
 * Cloudflare 与 Node 适配层均复用该工厂，只需注入各自平台的依赖。
 */
export function createApp(options: CreateAppOptions): Hono<AppBindings> {
  const app = new Hono<AppBindings>();

  app.use('*', async (c, next) => {
    await next();
    c.header(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains'
    );
  });

  app.use('*', loggerMiddleware());
  app.use('*', requestBudget);
  app.use('*', corsMiddleware());
  app.use('*', repoMiddleware(options.repo));

  app.onError(errorHandler);

  app.notFound(emptySite404);

  app.get('/rules/ai/:file', (c) =>
    aiRuleResponse(c.req.param('file'), new URL(c.req.url).origin)
  );
  registerRoutes(app);

  return app;
}
