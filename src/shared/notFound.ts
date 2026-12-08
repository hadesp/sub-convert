import type { Context } from 'hono';

export function emptySite404(c: Context): Response {
    return c.html('<html><head><title>404 Not Found</title></head><body><center><h1>404 Not Found</h1></center><hr><center>nginx</center></body></html>', 404, { 'Cache-Control': 'no-store' });
}
