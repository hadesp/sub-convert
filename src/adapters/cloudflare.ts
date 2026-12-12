import { createApp } from '../app';
import { createD1Repository } from '../db/factory';
import { runScheduledSubscriptionChecks } from '../services/subscription-status';
import { durableNamespace } from '../storage/state-store';

export { StateStore } from '../storage/state-store';

/**
 * Cloudflare Worker 入口。
 * 每次请求按当前 bindings 构造 App（Hono 实例足够轻量），
 * 保证短链服务按是否绑定 DB 动态启停。
 */
export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const repo = createD1Repository(env.DB);
    const app = createApp({ repo });
    const boundEnv: Env = {
      ...env,
      SUB_KV: env.STATE_STORE ? durableNamespace(env.STATE_STORE) : env.SUB_KV,
      SHORT_URL_ENABLED: repo !== null
    };
    return app.fetch(request, boundEnv, ctx);
  },
  async scheduled(event: ScheduledController, env: Env): Promise<void> {
    await runScheduledSubscriptionChecks(
      {
        ...env,
        SUB_KV: env.STATE_STORE
          ? durableNamespace(env.STATE_STORE)
          : env.SUB_KV
      },
      event.scheduledTime
    );
  }
} satisfies ExportedHandler<Env>;
