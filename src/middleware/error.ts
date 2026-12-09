import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { logPath } from './logger';

export function errorHandler(err: Error, c: Context): Response {
    c.header('Cache-Control', 'no-store');
    if (err instanceof HTTPException) {
        return c.json({ message: err.message }, err.status);
    }

    console.error('[error] unhandled request exception', {
        method: c.req.method, path: logPath(c.req.raw), status: 500,
        name: ['Error', 'TypeError', 'SyntaxError', 'RangeError', 'AbortError'].includes(err.name) ? err.name : 'Error'
    });
    return c.json({ message: 'Internal Server Error' }, 500);
}
