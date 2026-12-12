import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { kvLoginPage, kvPage } from '../../src/page/kv';

const upstream =
  'https://subscription.example/download?token=fake%2Btoken&flag=clash';
const profile = {
  id: 'primary',
  name: '主档案',
  enabled: true,
  headerAuthOnly: true,
  profileKey: 'profile-test-key',
  options: { target: 'clash', emoji: 'true' },
  slots: [
    {
      id: 'ai',
      name: '机场 A',
      enabled: true,
      mode: 'once',
      storedName: 'fastmao'
    },
    {
      id: 'local',
      name: '机场 B',
      enabled: true,
      mode: 'once',
      storedName: 'fastmao'
    }
  ]
};
const snapshot = {
  name: 'fastmao',
  bytes: 123,
  remainingBytes: 1024 ** 3,
  totalBytes: 2 * 1024 ** 3,
  remainingPercent: 50,
  fetchState: 'SUCCESS',
  subKey: 'first-key',
  accessKey: 'first-key',
  mode: 'remote'
};
const alerts = {
  enabled: false,
  senderEmail: 'alert@52052009.xyz',
  recipientEmail: 'a12340478@126.com',
  remainingPercent: 10,
  expiryDays: 7,
  webhookUrl: ''
};
const dashboard = {
  profiles: [
    {
      id: profile.id,
      name: profile.name,
      slots: [
        {
          id: 'ai',
          name: '机场 A',
          enabled: true,
          slot: 1,
          status: { state: 'HEALTHY', reasons: [] }
        },
        {
          id: 'local',
          name: '机场 B',
          enabled: true,
          slot: 2,
          storedName: 'fastmao',
          status: {
            state: 'INVALID',
            remainingBytes: 0,
            totalBytes: 2 * 1024 ** 3,
            reasons: ['流量已耗尽']
          }
        }
      ]
    }
  ],
  alerts: [
    {
      profileId: profile.id,
      slotId: 'local',
      profile: profile.name,
      slot: '机场 B',
      state: 'INVALID',
      reasons: ['流量已耗尽']
    }
  ]
};

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function runtime(
  html = kvPage,
  {
    hash = '',
    dark = false,
    authenticated = true,
    subscriptions = [snapshot] as (typeof snapshot & {
      localOnly?: boolean;
      health?: any;
    })[],
    paginated = false,
    statusData = dashboard
  } = {}
) {
  const elements = new Map<string, MockElement>();
  const pending = new Map<number, { callback: () => unknown; delay: number }>();
  let timer = 0;
  class MockElement {
    value = '';
    type = '';
    tag: string;
    children: MockElement[] = [];
    dataset: Record<string, string> = {};
    attributes = new Map<string, string>();
    hidden = false;
    disabled = false;
    checked = false;
    className = '';
    idValue = '';
    content = '';
    parent?: MockElement;
    handlers: Record<string, (event: any) => any> = {};
    focus = vi.fn();
    scrollIntoView = vi.fn();
    constructor(tag: string) {
      this.tag = tag;
    }

    set id(value: string) {
      this.idValue = value;
      elements.set(value, this);
    }

    get id() {
      return this.idValue;
    }

    set textContent(value: string) {
      this.content = value;
      this.replaceChildren();
    }

    get textContent() {
      return (
        this.content + this.children.map((child) => child.textContent).join('')
      );
    }

    get valueAsNumber() {
      return Number(this.value);
    }

    get firstElementChild() {
      return this.children[0];
    }

    get lastElementChild() {
      return this.children.at(-1);
    }

    get childElementCount() {
      return this.children.length;
    }

    addEventListener(event: string, handler: (event: any) => any) {
      this.handlers[event] = handler;
    }

    setAttribute(name: string, value: string) {
      this.attributes.set(name, value);
      if (name.startsWith('data-')) {
        const key = name
          .slice(5)
          .replace(/-([a-z])/g, (_match, char) => char.toUpperCase());
        this.dataset[key] = value;
      }
    }

    getAttribute(name: string) {
      return this.attributes.get(name);
    }

    removeAttribute(name: string) {
      this.attributes.delete(name);
    }

    get parentElement() {
      return this.parent;
    }

    append(...children: MockElement[]) {
      for (const child of children) {
        child.parent = this;
        this.children.push(child);
      }
    }

    replaceChildren(...children: MockElement[]) {
      for (const child of this.children) child.parent = undefined;
      this.children = [];
      this.append(...children);
    }

    remove = vi.fn(() => {
      if (this.parent)
        this.parent.children = this.parent.children.filter(
          (child) => child !== this
        );
    });

    reportValidity() {
      return true;
    }

    querySelectorAll(selector: string) {
      return this.children.flatMap((child) => find(child, selector));
    }

    querySelector(selector: string) {
      return this.querySelectorAll(selector)[0];
    }

    trigger(type: string, event = {}) {
      return this.handlers[type]?.({
        preventDefault() {},
        target: this,
        currentTarget: this,
        ...event
      });
    }
  }
  function find(node: MockElement, selector: string): MockElement[] {
    const tag = /^[a-z]+/.exec(selector)?.[0];
    const attr = /\[([\w-]+)(?:="([^"]+)")?\]/.exec(selector);
    const dataKey = attr?.[1].startsWith('data-')
      ? attr[1]
          .slice(5)
          .replace(/-([a-z])/g, (_match, char) => char.toUpperCase())
      : undefined;
    const value = dataKey
      ? node.dataset[dataKey]
      : attr?.[1] === 'type'
        ? node.type
        : attr
          ? node.getAttribute(attr[1])
          : undefined;
    const match =
      (!tag || node.tag === tag) &&
      (!selector.startsWith('.') ||
          node.className.split(' ').includes(selector.slice(1))) &&
          (!attr ||
              (value !== undefined &&
                  (attr[2] === undefined || value === attr[2]))) &&
                  (!selector.endsWith(':not(:disabled)') || !node.disabled) &&
                  (!selector.endsWith(':checked') || node.checked) &&
                  (!selector.includes('[value="') ||
                      node.value === /\[value="([^"]+)"\]/.exec(selector)?.[1]);
    return [
      ...(match ? [node] : []),
      ...node.children.flatMap((child) => find(child, selector))
    ];
  }
  const roots = new Set<MockElement>();
  for (const match of html.matchAll(
    /<([a-z][a-z0-9]*)\b([^<>]+(?:\bid="[^"]+"|name="client-mode")[^<>]*)>/g
  )) {
    const [, tag, attributes] = match;
    const id = /\bid="([^"]+)"/.exec(attributes)?.[1];
    const node = new MockElement(tag);
    if (id) node.id = id;
    node.hidden = /\bhidden\b/.test(attributes);
    node.type = /\btype="([^"]+)"/.exec(attributes)?.[1] ?? '';
    node.value = /\bvalue="([^"]+)"/.exec(attributes)?.[1] ?? '';
    for (const attribute of attributes.matchAll(/([\w-]+)="([^"]+)"/g))
      node.setAttribute(attribute[1], attribute[2]);
    roots.add(node);
  }
  const clipboard = { writeText: vi.fn(async (_value: string) => {}) };
  const responseFor = (
    url: string,
    options?: { method?: string; body?: string }
  ) => {
    if (!authenticated && html === kvPage)
      return Response.json({ message: '请登录' }, { status: 401 });
    if (url.startsWith('/desk/list?')) {
      const next = url.includes('cursor=');
      return Response.json({
        subscriptions: paginated
          ? subscriptions.slice(next ? 1 : 0, next ? 2 : 1)
          : subscriptions,
        cursor: paginated && !next ? subscriptions[0].name : '',
        list_complete: !paginated || next
      });
    }
    if (url === '/desk/profiles' && options?.method === 'GET')
      return Response.json({ profiles: [profile] });
    if (url === '/desk/profiles' || url === '/desk/profiles/primary')
      return Response.json({ id: profile.id });
    if (url === '/desk/sub-status' || url === '/desk/sub-status/refresh')
      return Response.json(statusData);
    if (url === '/desk/custom-rules') return Response.json({ rules: [] });
    if (url === '/desk/custom-ini')
      return Response.json({ enabled: false, ini: '' });
    if (url === '/desk/audit-logs') return Response.json({ logs: [] });
    if (url === '/desk/convert-auth') return Response.json({ enabled: false });
    if (url === '/desk/alerts')
      return options?.method === 'PUT'
        ? Response.json(JSON.parse(options.body!))
        : Response.json(alerts);
    if (url === '/desk/test-rules')
      return Response.json({
        results: [
          {
            name: JSON.parse(options!.body!).nodes[0],
            matched: ['🐢 低倍率节点'],
            excluded: ['🇯🇵 AI日本']
          }
        ]
      });
    return Response.json({
      nodes: 2,
      bytes: 456,
      subKey: 'new-key',
      accessKey: 'independent-sub-key'
    });
  };
  const fetch = vi.fn(async (url: string, options?: any) =>
    responseFor(url, options)
  );
  const location = { origin: 'https://worker.example', hash, reload: vi.fn() };
  const history = {
    pushState: vi.fn((_data, _title, value: string) => {
      location.hash = value;
    })
  };
  const localStorage = { getItem: vi.fn(() => null), setItem: vi.fn() };
  const root = new MockElement('html');
  const listeners = new Map<string, (() => void)[]>();
  const document = {
    documentElement: root,
    getElementById: (id: string) => elements.get(id) ?? null,
    createElement: (tag: string) => new MockElement(tag),
    querySelectorAll: (selector: string) =>
      [...roots].flatMap((node) => find(node, selector)),
    querySelector: (selector: string) =>
      [...roots].flatMap((node) => find(node, selector))[0]
  };
  const confirm = vi.fn(() => true);
  runInNewContext(html.match(/<script>([\s\S]*?)<\/script>/)![1], {
    document,
    fetch,
    navigator: { clipboard },
    location,
    history,
    localStorage,
    confirm,
    URL,
    URLSearchParams,
    Event,
    crypto,
    structuredClone,
    setTimeout(callback: () => unknown, delay: number) {
      pending.set(++timer, { callback, delay });
      return timer;
    },
    clearTimeout(handle: number) {
      pending.delete(handle);
    },
    matchMedia: () => ({ matches: dark, addEventListener() {} }),
    addEventListener(event: string, listener: () => void) {
      listeners.set(event, [...(listeners.get(event) ?? []), listener]);
    },
    dispatchEvent(event: Event) {
      listeners.get(event.type)?.forEach((listener) => listener());
    }
  });
  const get = (id: string) => elements.get(id)!;
  const request = (path: string, method: string) =>
    fetch.mock.calls.find(
      ([url, options]) => url === path && options.method === method
    )?.[1];
  const runRuleTimer = async () => {
    for (const [id, task] of pending)
      if (task.delay === 300) {
        pending.delete(id);
        await task.callback();
      }
  };
  return {
    get,
    clipboard,
    confirm,
    fetch,
    location,
    localStorage,
    root,
    history,
    request,
    runRuleTimer,
    listeners
  };
}

describe('cookie-only Desk pages', () => {
  it('updates old monitoring labels from refreshed pool metadata without an extra dashboard or inspection request', async () => {
    const statusData = structuredClone(dashboard) as any;
    for (const slot of statusData.profiles[0].slots) {
      slot.storedName = 'fastmao';
      slot.status = {
        state: 'WARNING',
        fetchState: 'LOCAL_REQUIRED',
        localOnly: true,
        nodes: 1,
        lastAttemptAt: '2026-12-12T03:00:00Z',
        reasons: ['上游 403，需要本地同步']
      };
    }
    const subscriptions = [
      { ...snapshot, health: { ...statusData.profiles[0].slots[0].status } }
    ];
    const { get, fetch } = runtime(kvPage, { statusData, subscriptions });
    await settle();
    expect(get('status-overview').textContent).toContain('仅本地同步');
    subscriptions[0].health = {
      state: 'HEALTHY',
      fetchState: 'SUCCESS',
      localOnly: false,
      nodes: 1,
      lastAttemptAt: '2026-12-12T03:01:00Z',
      reasons: []
    };
    await get('refresh-list').trigger('click');
    await settle();
    expect(get('status-overview').textContent).not.toMatch(/仅本地同步|403/);
    expect(get('desk-alert-banner').hidden).toBe(true);
    expect(
      fetch.mock.calls.filter(([url]) => url === '/desk/sub-status')
    ).toHaveLength(1);
    expect(
      fetch.mock.calls.some(([url]) =>
        url.startsWith('/desk/sub-status/refresh')
      )
    ).toBe(false);
  });
  it('loads the next subscription page on demand without losing existing rows or selection', async () => {
    const { get, fetch } = runtime(kvPage, {
      subscriptions: [snapshot, { ...snapshot, name: 'second' }],
      paginated: true
    });
    await settle();
    expect(get('library-load-more').hidden).toBe(false);
    expect(
      get('subscription-list').querySelectorAll('[data-stored-subscription]')
    ).toHaveLength(1);
    await get('library-load-more').trigger('click');
    await settle();
    expect(
      fetch.mock.calls.some(
        ([url]) => url === '/desk/list?limit=50&cursor=fastmao'
      )
    ).toBe(true);
    expect(
      get('subscription-list').querySelectorAll('[data-stored-subscription]')
    ).toHaveLength(2);
    expect(get('library-load-more').hidden).toBe(true);
  });
  it('renders a standalone login card and sends the password only to the existing login API', async () => {
    const { get, fetch, location, localStorage } = runtime(kvLoginPage);
    expect(kvLoginPage).toContain('<title>Notes · 写作台</title>');
    expect(kvLoginPage).toContain('noindex,nofollow');
    expect(kvLoginPage).not.toMatch(
      /订阅|节点|档案|固化|分流|巡检|告警|Clash|Mihomo|Nikki|代理|管理控制台|主密码/i
    );
    expect(kvLoginPage).not.toContain('id="subscription-list"');
    expect(get('master-password').type).toBe('password');
    get('login-password-toggle').trigger('click');
    expect(get('master-password').type).toBe('text');
    expect(get('login-password-toggle').getAttribute('aria-pressed')).toBe(
      'true'
    );
    get('master-password').value = 'login-test-password';
    await get('login-form').trigger('submit');
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe('/desk/login');
    expect(options.credentials).toBe('same-origin');
    expect(JSON.parse(options.body)).toEqual({
      password: 'login-test-password'
    });
    expect(get('master-password').value).toBe('');
    expect(get('master-password').type).toBe('password');
    expect(location.reload).toHaveBeenCalledOnce();
    expect(localStorage.setItem).not.toHaveBeenCalled();
  });

  it('displays a rejected password without auto-reloading the login page', async () => {
    const { get, fetch, location } = runtime(kvLoginPage);
    fetch.mockResolvedValueOnce(
      Response.json({ message: '主密码错误。' }, { status: 401 })
    );
    await get('login-form').trigger('submit');
    expect(get('login-status').textContent).toBe('口令无效。');
    expect(get('desk-toasts').firstElementChild.dataset.tone).toBe('error');
    expect(location.reload).not.toHaveBeenCalled();
  });

  it('restores hash tabs, supports keyboard navigation and persists only the theme choice', async () => {
    const { get, history, location, listeners, localStorage, root } = runtime(
      kvPage,
      { hash: '#rules', dark: true }
    );
    await settle();
    expect(get('view-profiles').hidden).toBe(true);
    expect(get('view-rules').hidden).toBe(false);
    expect(get('tab-rules').getAttribute('aria-selected')).toBe('true');
    get('tab-rules').trigger('keydown', { key: 'ArrowRight' });
    expect(get('view-monitor').hidden).toBe(false);
    expect(get('tab-monitor').focus).toHaveBeenCalled();
    expect(history.pushState).toHaveBeenCalledWith(null, '', '#monitor');
    location.hash = '#snapshots';
    listeners.get('popstate')?.[0]();
    expect(get('view-snapshots').hidden).toBe(false);
    get('theme-toggle').trigger('click');
    expect(root.dataset.theme).toBe('light');
    expect(localStorage.setItem).toHaveBeenCalledExactlyOnceWith(
      'desk-theme',
      'light'
    );
  });

  it('keeps API credentials same-origin and reloads a stale admin session only once', async () => {
    const { fetch, location } = runtime(kvPage, { authenticated: false });
    await settle();
    expect(
      fetch.mock.calls.every(
        ([url, options]) =>
          url.startsWith('/desk/') && options.credentials === 'same-origin'
      )
    ).toBe(true);
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('preserves a pasted URL exactly, creates a password-specific link and copies it', async () => {
    const { get, request, clipboard } = runtime();
    await settle();
    get('name').value = 'sanyuan';
    get('source').value = upstream;
    get('sub-key').value = 'custom-sub-key';
    await get('fetch-form').trigger('submit');
    const options = request('/desk/sub/sanyuan', 'PUT');
    expect(JSON.parse(options.body)).toEqual({
      mode: 'remote',
      url: upstream,
      subKey: 'custom-sub-key',
      autoRefresh: false,
      localOnly: false,
      intervalSeconds: 21600
    });
    expect(options.headers).toEqual({ 'Content-Type': 'application/json' });
    expect(options.credentials).toBe('same-origin');
    expect(get('result').textContent).toContain('2 个有效节点');
    expect((get('permanent-link') as any).href).toBe(
      'https://worker.example/assets/sanyuan.js?v=independent-sub-key'
    );
    await get('copy-button').trigger('click');
    expect(clipboard.writeText).toHaveBeenCalledWith(
      (get('permanent-link') as any).href
    );
  });

  it('masks stored passwords, allows reveal and rotation, and copies only the current link', async () => {
    const { get, request, clipboard } = runtime();
    await settle();
    const card = get('subscription-list').querySelector(
      '[data-stored-subscription="fastmao"]'
    );
    expect(card.textContent).toContain('1.00 GiB');
    expect(card.querySelector('progress')?.getAttribute('aria-label')).toBe(
      '已用流量 50%'
    );
    const secret = card.querySelector('[data-field="snapshot-password"]');
    expect(secret.value).toBe('first-key');
    expect(secret.type).toBe('password');
    secret.parent.children[1].trigger('click');
    expect(secret.type).toBe('text');
    const change = card.querySelector('form');
    const actions = card.querySelector('details').querySelector('.actions');
    const [copy, , edit, remove] = actions.children;
    edit.trigger('click');
    expect(change.hidden).toBe(false);
    change.querySelector('input').value = 'new-key';
    await change.trigger('submit');
    expect(
      JSON.parse(request('/desk/sub/fastmao/password', 'POST').body)
    ).toEqual({ newPassword: 'new-key' });
    expect(secret.value).toBe('independent-sub-key');
    expect(secret.type).toBe('password');
    await copy.trigger('click');
    expect(clipboard.writeText).toHaveBeenCalledWith(
      'https://worker.example/assets/fastmao.js?v=independent-sub-key'
    );
    await remove.trigger('click');
    expect(request('/desk/sub/fastmao', 'DELETE').credentials).toBe(
      'same-origin'
    );
    expect(card.remove).toHaveBeenCalledOnce();
  });

  it('copies profile-only credentials, keeps slot order in the payload and paints monitor health', async () => {
    const { get, request, clipboard, history } = runtime();
    await settle();
    expect(get('view-profiles').hidden).toBe(false);
    const card = get('profile-nav').firstElementChild;
    expect(card.textContent).toContain('2 槽位');
    expect(card.getAttribute('aria-pressed')).toBe('false');
    expect(get('profile-select').value).toBe('');
    expect(get('profile-empty').hidden).toBe(false);
    expect(get('profile-editor').hidden).toBe(true);
    card.trigger('click');
    expect(get('profile-select').value).toBe('primary');
    expect(get('profile-empty').hidden).toBe(true);
    expect(get('profile-editor').hidden).toBe(false);
    expect(get('profile-message').textContent).toBe('');
    await get('profile-copy').trigger('click');
    await get('header-copy').trigger('click');
    expect(clipboard.writeText.mock.calls).toEqual([
      ['https://worker.example/sub/profile/primary'],
      ['X-Key: profile-test-key']
    ]);
    const slots = get('profile-slots');
    expect(
      slots.firstElementChild.querySelector('[data-role="ai"]').textContent
    ).toBe('AI 池');
    expect(
      slots.lastElementChild.querySelector('[data-health="INVALID"]')
        .textContent
    ).toContain('失效');
    slots.lastElementChild
      .querySelector('[data-slot-action="up"]')
      .trigger('click');
    expect(slots.firstElementChild.dataset.slotId).toBe('local');
    await get('profile-editor').trigger('submit');
    const payload = JSON.parse(request('/desk/profiles/primary', 'PUT').body);
    expect(payload.options).toMatchObject({ target: 'clash', emoji: 'true' });
    expect(payload.slots.map((slot: { id: string }) => slot.id)).toEqual([
      'local',
      'ai'
    ]);
    expect(payload.slots[0]).toEqual(profile.slots[1]);
    expect(get('profile-select').value).toBe('primary');
    expect(get('profile-editor').hidden).toBe(false);
    expect(get('desk-alert-banner').dataset.health).toBe('INVALID');
    expect(get('health-invalid').textContent).toBe('1');
    get('desk-alert-banner').querySelector('button').trigger('click');
    expect(history.pushState).toHaveBeenCalledWith(null, '', '#monitor');
    expect(get('view-monitor').hidden).toBe(false);
    await get('status-refresh').trigger('click');
    expect(request('/desk/sub-status/refresh', 'POST')).toBeTruthy();
  });

  it('fetches all eligible subscriptions with no selection and only eligible selections when checked', async () => {
    const { get, fetch } = runtime(kvPage, {
      subscriptions: [
        snapshot,
        { ...snapshot, name: '代理二' },
        { ...snapshot, name: 'local', localOnly: true },
        { ...snapshot, name: 'custom', mode: 'manual' }
      ]
    });
    await settle();
    const refresh = get('library-fetch-batch');
    const paths = () =>
      fetch.mock.calls
        .filter(([url]) => url.endsWith('/refresh'))
        .map(([url]) => url);
    expect(refresh.disabled).toBe(false);
    await refresh.trigger('click');
    expect(paths()).toEqual([
      '/desk/sub/fastmao/refresh',
      `/desk/sub/${encodeURIComponent('代理二')}/refresh`
    ]);
    expect(get('library-batch-status').textContent).toContain(
      '抓取成功 2 项，跳过 2 项'
    );

    fetch.mockClear();
    const check = (name: string) => {
      const input = get('subscription-list').querySelector(
        `[data-pool-select="${name}"]`
      );
      input.checked = true;
      input.trigger('change');
    };
    check('local');
    expect(refresh.disabled).toBe(true);
    check('fastmao');
    await refresh.trigger('click');
    expect(paths()).toEqual(['/desk/sub/fastmao/refresh']);
    expect(get('library-batch-status').textContent).toContain(
      '抓取成功 1 项，跳过 1 项'
    );
  });

  it('confirms selected deletions and keeps subscriptions rejected by the server', async () => {
    const { get, confirm, fetch } = runtime(kvPage, {
      subscriptions: [snapshot, { ...snapshot, name: 'linked' }]
    });
    await settle();
    const remove = get('library-delete-batch');
    expect(remove.disabled).toBe(true);
    const all = get('library-select-all');
    all.checked = true;
    all.trigger('change');
    expect(remove.disabled).toBe(false);
    confirm.mockReturnValueOnce(false);
    await remove.trigger('click');
    expect(
      fetch.mock.calls.some(([, options]) => options.method === 'DELETE')
    ).toBe(false);

    fetch
      .mockResolvedValueOnce(Response.json({ deleted: true }))
      .mockResolvedValueOnce(
        Response.json(
          { message: '该节点池仍被档案引用。请先解除关联。' },
          { status: 409 }
        )
      );
    await remove.trigger('click');
    expect(confirm.mock.calls).toHaveLength(2);
    expect(
      fetch.mock.calls
        .filter(([, options]) => options.method === 'DELETE')
        .map(([url]) => url)
    ).toEqual(['/desk/sub/fastmao', '/desk/sub/linked']);
    const list = get('subscription-list');
    expect(
      list.querySelector('[data-stored-subscription="fastmao"]')
    ).toBeUndefined();
    expect(
      list.querySelector('[data-stored-subscription="linked"]')
    ).toBeDefined();
    expect(get('library-selected').textContent).toBe('已选 1 项');
    expect(get('library-batch-status').textContent).toContain(
      '删除成功 1 项，失败 1 项。linked（该节点池仍被档案引用。'
    );
  });

  it('starts with all slots collapsed, opens just one, and saves library associations without source URLs', async () => {
    const { get, request } = runtime();
    await settle();
    get('profile-nav').firstElementChild.trigger('click');
    const [first, second] = get('profile-slots').children;
    expect(first.querySelector('.slot-fields').hidden).toBe(true);
    expect(second.querySelector('.slot-fields').hidden).toBe(true);
    first.querySelector('[data-slot-expand]').trigger('click');
    expect(first.querySelector('.slot-fields').hidden).toBe(false);
    second.querySelector('[data-slot-expand]').trigger('click');
    expect(first.querySelector('.slot-fields').hidden).toBe(true);
    expect(second.querySelector('.slot-fields').hidden).toBe(false);
    await get('profile-editor').trigger('submit');
    const payload = JSON.parse(request('/desk/profiles/primary', 'PUT').body);
    expect(payload.slots[1]).toEqual(profile.slots[1]);
    expect(JSON.stringify(payload)).not.toContain(upstream);
  });

  it('returns to the profile list without navigating or reloading and can reopen the same profile', async () => {
    const { get, fetch, location, history } = runtime(kvPage, {
      hash: '#profiles'
    });
    await settle();
    const nav = get('profile-nav');
    nav.firstElementChild.trigger('click');
    expect(get('profile-editor').hidden).toBe(false);

    const back = get('profile-back');
    expect(back.type).toBe('button');
    const requestCount = fetch.mock.calls.length;
    back.trigger('click');
    expect(get('profile-editor').hidden).toBe(true);
    expect(get('profile-empty').hidden).toBe(false);
    expect(get('profile-select').value).toBe('');
    expect(nav.firstElementChild.getAttribute('aria-pressed')).toBe('false');
    expect(nav.firstElementChild.focus).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(requestCount);
    expect(location.reload).not.toHaveBeenCalled();
    expect(history.pushState).not.toHaveBeenCalled();

    nav.firstElementChild.trigger('click');
    expect(get('profile-editor').hidden).toBe(false);
    expect(get('profile-select').value).toBe('primary');
  });

  it('debounces rule requests, renders expandable result groups and clears the preview', async () => {
    const { get, request, runRuleTimer } = runtime();
    await settle();
    get('rule-examples').trigger('click');
    expect(request('/desk/test-rules', 'POST')).toBeUndefined();
    await runRuleTimer();
    expect(
      JSON.parse(request('/desk/test-rules', 'POST').body).nodes
    ).toHaveLength(3);
    const result = get('rule-result').firstElementChild;
    expect(result.querySelector('[data-match="true"]').textContent).toContain(
      '低倍率节点'
    );
    expect(result.querySelector('details').textContent).toContain('AI日本');
    get('rule-clear').trigger('click');
    expect(get('rule-result').childElementCount).toBe(0);
  });

  it('saves alert settings, sends the test only on click, and keeps master-password and logout API contracts', async () => {
    const { get, request, location } = runtime();
    await settle();
    get('alert-enabled').checked = true;
    await get('alert-settings').trigger('submit');
    expect(JSON.parse(request('/desk/alerts', 'PUT').body)).toEqual({
      ...alerts,
      enabled: true
    });
    expect(request('/desk/alerts/test', 'POST')).toBeUndefined();
    await get('alert-test').trigger('click');
    expect(request('/desk/alerts/test', 'POST').credentials).toBe(
      'same-origin'
    );
    expect(get('alert-message').textContent).toContain('发送测试邮件');
    get('current-password').value = 'old-master';
    get('new-password').value = 'new-master';
    get('confirm-password').value = 'mismatch';
    await get('password-form').trigger('submit');
    expect(get('password-status').textContent).toContain('不一致');
    expect(request('/desk/password', 'POST')).toBeUndefined();
    get('confirm-password').value = 'new-master';
    await get('password-form').trigger('submit');
    expect(JSON.parse(request('/desk/password', 'POST').body)).toEqual({
      oldPassword: 'old-master',
      newPassword: 'new-master',
      confirmPassword: 'new-master'
    });
    expect(get('current-password').value).toBe('');
    await get('logout-button').trigger('click');
    expect(request('/desk/logout', 'POST')).toBeTruthy();
    expect(location.reload).toHaveBeenCalledOnce();
  });
});
