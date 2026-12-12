import type { AppBindings } from '../bindings';
import type { AtomicNamespace } from '../storage/state-store';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { HTTPException } from 'hono/http-exception';
import {
  playlistContentType,
  proxyHls,
  rewriteChannelList
} from '../core/tvProxy';
import { tvLoginPage, tvPage } from '../page/tv';
import {
  checkFailureLock,
  clearFailures,
  recordFailure
} from '../services/request-limits';
import {
  authorizeAdmin,
  clearAdminSession,
  getMasterKey,
  hasAdminSession,
  matchesKey,
  privateKvHeaders,
  randomSubscriptionKey,
  sameOrigin,
  setAdminSession,
  tvSession,
  validatePassword
} from '../shared/kvAuth';
import { recordHead } from '../storage/metadata';

export const tvRoute = new Hono<AppBindings>();
const filePrefix = 'tvfile:';
const allowedFilename = /^[\w.-]+\.(?:m3u8?|json|txt)$/i;
const maxFileSize = 8 * 1024 * 1024;
const pageHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy':
    'default-src \'none\'; style-src \'unsafe-inline\'; script-src \'unsafe-inline\'; connect-src \'self\'; base-uri \'none\'; frame-ancestors \'none\'; form-action \'self\''
};

interface TvFileMetadata {
  contentType: string;
  size: number;
  updatedAt: string;
  subKey: string;
}

function fileName(value: unknown): string {
  if (
    typeof value !== 'string' ||
    value.length > 128 ||
    !allowedFilename.test(value)
  ) {
    throw new HTTPException(400, {
      message:
        '文件名最多 128 个字符，只可使用英文字母、数字、短横线、下划线和点，后缀须为 .m3u、.m3u8、.json 或 .txt。'
    });
  }
  return value;
}

function contentTypeFor(name: string): string {
  if (/\.m3u8?$/i.test(name)) return playlistContentType;
  if (/\.json$/i.test(name)) return 'application/json; charset=utf-8';
  return 'text/plain; charset=utf-8';
}

function fileDetails(
  baseUrl: string,
  filename: string,
  { contentType, size, updatedAt, subKey }: TvFileMetadata
) {
  const url = new URL(`/tv/raw/${encodeURIComponent(filename)}`, baseUrl);
  url.searchParams.set('v', subKey);
  return { filename, size, updatedAt, contentType, url: url.href };
}

async function parseInput<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (error instanceof Error && error.name === 'BodyLimitError') {
      throw new HTTPException(413, { message: '请求内容过大。' });
    }
    throw new HTTPException(400, { message: '请求格式不正确。' });
  }
}

tvRoute.use('*', async (c, next) => {
  privateKvHeaders(c);
  await next();
});

tvRoute.get('/', async (c) => {
  c.header('Referrer-Policy', 'same-origin');
  const loggedIn = await hasAdminSession(c, undefined, tvSession);
  return c.html(loggedIn ? tvPage : tvLoginPage(), 200, pageHeaders);
});

tvRoute.post('/login', bodyLimit({ maxSize: 16_384 }), async (c) => {
  sameOrigin(c);
  await checkFailureLock(c, 'login');
  const master = await getMasterKey(c.env);
  if (!c.env.SUB_KV || !master)
    throw new HTTPException(503, { message: '文件托管服务尚未配置。' });
  const json =
    c.req.header('Content-Type')?.split(';')[0].toLowerCase() ===
    'application/json';
  const password = json
    ? (await parseInput(() => c.req.json<{ password?: unknown }>()))?.password
    : (await parseInput(() => c.req.formData())).get('password');
  if (typeof password !== 'string' || !matchesKey(password, master)) {
    await recordFailure(c, 'login');
    if (!json) {
      c.header('Referrer-Policy', 'same-origin');
      return c.html(tvLoginPage(true), 401, pageHeaders);
    }
    throw new HTTPException(401, { message: '主密码错误。' });
  }
  await clearFailures(c, 'login');
  await setAdminSession(c, master, tvSession);
  return json ? c.json({ ok: true }) : c.redirect('/tv', 303);
});

tvRoute.post('/logout', (c) => {
  sameOrigin(c);
  clearAdminSession(c, tvSession);
  return c.redirect('/tv', 303);
});

tvRoute.post(
  '/upload',
  bodyLimit({
    maxSize: maxFileSize + 65_536,
    onError: () => {
      throw new HTTPException(413, { message: '文件大小上限为 8 MiB。' });
    }
  }),
  async (c) => {
    const { kv } = await authorizeAdmin(c, tvSession);
    const form = await parseInput(() => c.req.formData());
    const file = form.get('file');
    if (!file || typeof file === 'string')
      throw new HTTPException(400, { message: '请选择要上传的文件。' });
    if (file.size > maxFileSize)
      throw new HTTPException(413, { message: '文件大小上限为 8 MiB。' });

    const filename = fileName(form.get('filename') || file.name);
    const key = filePrefix + filename;
    const inputKey = form.get('subKey');
    let subKey: string;
    if (inputKey === null || inputKey === '') {
      const existing = await kv.list<TvFileMetadata>({ prefix: key, limit: 1 });
      subKey =
        existing.keys.find((item) => item.name === key)?.metadata?.subKey ??
        randomSubscriptionKey();
    } else {
      subKey = validatePassword(inputKey);
    }

    const metadata: TvFileMetadata = {
      contentType: contentTypeFor(filename),
      size: file.size,
      updatedAt: new Date().toISOString(),
      subKey
    };
    await kv.put(key, await file.arrayBuffer(), { metadata });
    return c.json(fileDetails(c.req.url, filename, metadata), 201);
  }
);

tvRoute.get('/list', async (c) => {
  const { kv } = await authorizeAdmin(c, tvSession);
  const files: ReturnType<typeof fileDetails>[] = [];
  let cursor: string | undefined;
  do {
    const page = await kv.list<TvFileMetadata>({ prefix: filePrefix, cursor });
    for (const { name, metadata } of page.keys) {
      if (metadata)
        files.push(
          fileDetails(c.req.url, name.slice(filePrefix.length), metadata)
        );
    }
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  files.sort(
    (a, b) =>
      b.updatedAt.localeCompare(a.updatedAt) ||
      a.filename.localeCompare(b.filename)
  );
  return c.json({ files });
});

tvRoute.delete('/file/:filename', async (c) => {
  const { kv } = await authorizeAdmin(c, tvSession);
  const filename = fileName(c.req.param('filename'));
  await kv.delete(filePrefix + filename);
  return c.json({ filename, deleted: true });
});

async function isHostedFileKey(kv: KVNamespace, key: string): Promise<boolean> {
  const atomic = kv as Partial<AtomicNamespace>;
  if (atomic.hasHostedFileKey) return atomic.hasHostedFileKey(key);
  let cursor: string | undefined;
  do {
    const page = await kv.list<TvFileMetadata>({ prefix: filePrefix, cursor });
    if (page.keys.some(({ metadata }) => matchesKey(key, metadata?.subKey)))
      return true;
    cursor = page.list_complete ? undefined : page.cursor;
  } while (cursor);
  return false;
}

tvRoute.get('/proxy', async (c) => {
  await checkFailureLock(c, 'tv');
  const key = c.req.query('v') ?? c.req.query('key');
  if (!key) {
    await recordFailure(c, 'tv');
    throw new HTTPException(401, { message: '直播访问密码无效。' });
  }
  const kv = c.env.SUB_KV;
  if (!kv) throw new HTTPException(503, { message: '文件托管服务尚未配置。' });
  if (
    !matchesKey(key, await getMasterKey(c.env)) &&
    !(await isHostedFileKey(kv, key))
  ) {
    await recordFailure(c, 'tv');
    throw new HTTPException(401, { message: '直播访问密码无效。' });
  }
  return proxyHls(c.req.raw, c.req.query('url'), key);
});

// Hono dispatches HEAD through this GET handler with the original request method.
tvRoute.get('/raw/:filename', async (c) => {
  c.header('Access-Control-Allow-Origin', '*');
  await checkFailureLock(c, 'tv');
  const key = c.req.query('v') ?? c.req.query('key');
  if (!key) {
    await recordFailure(c, 'tv');
    throw new HTTPException(401, { message: '文件访问密码无效。' });
  }

  const filename = fileName(c.req.param('filename'));
  const kv = c.env.SUB_KV;
  if (!kv) throw new HTTPException(503, { message: '文件托管服务尚未配置。' });
  const [master, head] = await Promise.all([
    getMasterKey(c.env),
    recordHead(kv, filePrefix + filename)
  ]);
  const metadata = head?.metadata as TvFileMetadata | undefined;
  if (!matchesKey(key, metadata?.subKey) && !matchesKey(key, master)) {
    await recordFailure(c, 'tv');
    throw new HTTPException(401, { message: '文件访问密码无效。' });
  }
  if (!head) throw new HTTPException(404, { message: '文件不存在。' });
  const contentType = contentTypeFor(filename);
  const rewrite =
    contentType === playlistContentType && c.req.query('proxy') === '1';
  c.header('Content-Type', contentType);
  c.header('X-Content-Type-Options', 'nosniff');
  if (!rewrite && metadata) c.header('Content-Length', String(metadata.size));
  if (metadata?.updatedAt)
    c.header('Last-Modified', new Date(metadata.updatedAt).toUTCString());
  if (head.contentHash) c.header('ETag', `"${head.contentHash}"`);
  if (c.req.method === 'HEAD') {
    if (metadata) c.header('Content-Length', String(metadata.size));
    return c.body(null);
  }
  const value = await kv.get(filePrefix + filename, 'stream');
  if (value === null) throw new HTTPException(404, { message: '文件不存在。' });
  if (rewrite)
    return c.body(rewriteChannelList(await new Response(value).text(), key));
  return c.body(value);
});
