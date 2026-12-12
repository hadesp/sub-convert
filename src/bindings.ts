import type { IUrlRepository } from './db/types';
import type { AlertMessage } from './services/subscription-alerts';

/**
 * AppEnv 统一 Cloudflare Worker Bindings 与 Node.js process.env 的形态。
 * Cloudflare 端由 Worker Binding 注入；Node 端由 adapters/node.ts 从 process.env 装配。
 */
export interface AppEnv {
  BACKEND?: string;
  DEFAULT_BACKEND?: string;
  CUSTOM_BACKEND?: string;
  LOCK_BACKEND?: boolean;
  REMOTE_CONFIG?: string;
  CHUNK_COUNT?: string;
  /** Cloudflare D1 binding；Node 环境下不存在 */
  DB?: D1Database;
  /** 是否启用短链服务（由适配层根据 DB / Repository 注入情况决定） */
  SHORT_URL_ENABLED?: boolean;
  /** 短链管理页访问密钥；未配置时禁止进入管理页 */
  SHORT_URL_KEY?: string;
  ADMIN_KEY?: string;
  ALERT_WEBHOOK_URL?: string;
  EMAIL?: { send: (message: AlertMessage) => Promise<unknown> };
  SUB_KV?: KVNamespace;
  STATE_STORE?: DurableObjectNamespace;
  REQUEST_RATE?: {
    limit: (input: { key: string }) => Promise<{ success: boolean }>;
  };
  LOGIN_RATE?: {
    limit: (input: { key: string }) => Promise<{ success: boolean }>;
  };
  TV_FAILURE_RATE?: {
    limit: (input: { key: string }) => Promise<{ success: boolean }>;
  };
  ANON_CONVERT_RATE?: {
    limit: (input: { key: string }) => Promise<{ success: boolean }>;
  };
}

/** Hono Context Variables，用于跨中间件传递依赖 */
export interface AppVars {
  repo: IUrlRepository | null;
}

export interface AppBindings {
  Bindings: AppEnv;
  Variables: AppVars;
}
