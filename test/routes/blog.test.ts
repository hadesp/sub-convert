import { describe, expect, it } from 'vitest';
import { createApp } from '../../src/app';

const app = createApp({ repo: null });
describe('public blog homepage', () => {
  it('serves four native expandable posts, automatic themes and no sensitive text or external dependencies', async () => {
    const response = await app.fetch(
      new Request('https://blog.52052009.xyz/'),
      {} as Env
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('text/html');
    const html = await response.text();
    expect(html).toContain('数字花园 / Notes');
    expect(html.match(/<details>/g)).toHaveLength(4);
    expect(html.match(/<summary>/g)).toHaveLength(4);
    expect(html.match(/<article /g)).toHaveLength(4);
    expect(html).toContain('prefers-color-scheme:dark');
    expect(html).toContain('prefers-reduced-motion:reduce');
    expect(html).not.toMatch(
      /\/desk|\/sub|\/assets|代理|订阅|KV|https?:\/\/|<script|<link\b|@import|url\(/i
    );
    expect(response.headers.get('Content-Security-Policy')).toContain(
      'default-src \'none\''
    );
  });

  it('keeps unknown routes at 404, the desk login page working and HEAD bodyless', async () => {
    expect(
      (
        await app.fetch(
          new Request('https://blog.52052009.xyz/notes/unknown'),
          {} as Env
        )
      ).status
    ).toBe(404);
    const desk = await app.fetch(
      new Request('https://blog.52052009.xyz/desk'),
      {} as Env
    );
    expect(desk.status).toBe(200);
    expect(await desk.text()).toContain('id="login-form"');
    const head = await app.fetch(
      new Request('https://blog.52052009.xyz/', { method: 'HEAD' }),
      {} as Env
    );
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
  });
});
