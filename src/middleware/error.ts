import type { Context } from 'hono';
import { HTTPException } from 'hono/http-exception';

export async function errorHandler(err: Error, c: Context): Promise<Response> {
    c.header('Cache-Control', 'no-store');
    if (err instanceof HTTPException) {
        return c.json({ message: err.message }, err.status);
    }

    console.error('[error] unhandled request exception', 500);
    return c.json({ message: 'Internal Server Error' }, 500);
}
