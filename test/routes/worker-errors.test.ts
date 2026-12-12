import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { errorHandler } from '../../src/middleware/error';

it('logs a bounded error summary without request queries or subscription credentials', async () => {
  const logger = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const app = new Hono().onError(errorHandler);
    app.get('/sub', (c) => {
      const error = new TypeError(
        `Download failed ${c.req.query('url')} key=${c.req.query('key')}`
      );
      error.stack += `\n${'    at example (source.ts:10:2)\n'.repeat(200)}`;
      throw error;
    });
    const params = new URLSearchParams({
      url: 'https://private.example/path?id=hide-me',
      key: 'secret-test-key'
    });
    const response = await app.request(`/sub?${params}`, {
      headers: { 'X-Age-Public-Key': 'age-secret-from-header' }
    });
    expect(response.status).toBe(500);
    const [, logged] = logger.mock.calls[0];
    expect(logged).toMatchObject({
      method: 'GET',
      path: '/sub',
      name: 'TypeError',
      status: 500
    });
    expect(logged).not.toHaveProperty('stack');
    expect(logged).not.toHaveProperty('message');
    expect(JSON.stringify(logged)).not.toMatch(
      /private\.example|hide-me|secret-test-key|age-secret-from-header/
    );
  } finally {
    logger.mockRestore();
  }
});
