import type { MiddlewareHandler } from 'hono';
import type { AppBindings } from '../bindings';
export const requestBudget: MiddlewareHandler<AppBindings> = async (c, next) => {
    const path = new URL(c.req.url).pathname;
    const login = path === '/desk/login' || path === '/tv/login';
    const expensive = path === '/sub' || path.startsWith('/sub/') || path.startsWith('/rules/ai/') || path.startsWith('/desk/');
    if (c.req.url.length > 24_000) return c.json({ message: '请求地址过长。' }, 414);
    if (login || expensive) {
        const limiter = login ? c.env.LOGIN_RATE : c.env.REQUEST_RATE;
        if (limiter && !(await limiter.limit({ key: (c.req.header('CF-Connecting-IP') ?? 'unknown') + (login ? ':login' : ':requests') })).success) {
            c.header('Retry-After', '60'); return c.json({ message: '请求过于频繁，请稍后重试。' }, 429);
        }
    }
    return next();
};
