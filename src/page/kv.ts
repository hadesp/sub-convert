import {
  deskAlertsPanel,
  deskProfilePanel,
  deskProfileScript,
  deskRulePanel
} from './desk-profiles';
import { deskQrScript } from './desk-qr.generated';
import { deskStyle } from './desk-style';
import {
  deskSecurityPanel,
  deskTemplatesPanel,
  deskToolsScript,
  deskUtilityDialogs
} from './desk-tools';

const brand = '<span class="brand-mark" aria-hidden="true"></span>';
const toast =
  '<div id="desk-toasts" class="toast-region" aria-hidden="true"></div>';
const tabs = [
  ['profiles', '订阅档案'],
  ['snapshots', '订阅库'],
  ['rules', '规则与模板'],
  ['monitor', '监控与安全']
];
const tabButtons = tabs
  .map(
    ([id, name], index) =>
      `<button type="button" class="tab btn-ghost" role="tab" id="tab-${
        id
      }" aria-controls="view-${id}" aria-selected="${index === 0}" tabindex="${index === 0 ? '0' : '-1'}" data-desk-tab="${id}">${
        name
      }</button>`
  )
  .join('');
const view = (id: string, content: string) =>
  `<section class="stack" id="view-${id}" role="tabpanel" aria-labelledby="tab-${
    id
  }"${id === 'profiles' ? '' : ' hidden'}>${content}</section>`;

const commonScript = String.raw`
const desk = (() => {
  const get = id => document.getElementById(id);
  const element = (tag, content = '', className = '') => {
    const node = document.createElement(tag);
    node.textContent = content;
    if (className) node.className = className;
    return node;
  };
  function button(label, style, action, options = {}) {
    const node = element('button', label, 'btn-' + style + (options.label ? ' icon-btn' : ''));
    node.type = 'button';
    node.disabled = !!options.disabled;
    if (options.label) {
      node.setAttribute('aria-label', options.label);
      node.title = options.label;
    }
    node.addEventListener('click', action);
    return node;
  }
  let refreshing = false;
  async function api(path, method = 'GET', data, reloadOnUnauthorized = true, headers) {
    const options = { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error' };
    if (data !== undefined) {
      options.headers = headers ?? { 'Content-Type': 'application/json' };
      options.body = headers ? data : JSON.stringify(data);
    }
    const response = await fetch(path, options);
    if (response.status === 401 && reloadOnUnauthorized && !refreshing) {
      refreshing = true;
      location.reload();
    }
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(result.message || '请求失败（HTTP ' + response.status + '）');
    return result;
  }
  function report(id, text, tone = '') {
    const status = get(id);
    status.textContent = text;
    status.dataset.tone = tone;
    if (!tone || !text) return;
    const region = get('desk-toasts');
    const item = element('div', '', 'toast');
    item.dataset.tone = tone;
    item.append(element('span', tone === 'error' ? '!' : '✓', 'toast-mark'), element('span', text));
    if (region.childElementCount >= 4) region.firstElementChild.remove();
    region.append(item);
    setTimeout(() => item.remove(), 4600);
  }
  function passwordToggle(input, control) {
    const set = reveal => {
      input.type = reveal ? 'text' : 'password';
      control.textContent = reveal ? '隐藏' : '显示';
      control.setAttribute('aria-label', reveal ? '隐藏密码' : '显示密码');
      control.setAttribute('aria-pressed', String(reveal));
    };
    control.addEventListener('click', () => set(input.type === 'password'));
    set(false);
    return () => set(false);
  }
  function applyTheme() {
    const root = document.documentElement;
    const preference = globalThis.matchMedia?.('(prefers-color-scheme: dark)');
    const control = get('theme-toggle');
    let stored;
    try { stored = localStorage.getItem('desk-theme'); } catch { /* Storage can be disabled. */ }
    let theme = stored === 'dark' || stored === 'light' ? stored : undefined;
    function update() {
      if (theme) root.dataset.theme = theme;
      else delete root.dataset.theme;
      if (!control) return;
      const dark = theme === 'dark' || (!theme && preference?.matches);
      control.setAttribute('aria-pressed', String(!!dark));
      control.title = dark ? '切换浅色主题' : '切换深色主题';
      control.setAttribute('aria-label', control.title);
      if (control.firstElementChild) control.firstElementChild.textContent = dark ? '☀' : '☾';
    }
    control?.addEventListener('click', () => {
      theme = (theme ?? (preference?.matches ? 'dark' : 'light')) === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('desk-theme', theme); } catch { /* Keep using the in-memory choice. */ }
      update();
    });
    preference?.addEventListener?.('change', update);
    update();
  }
  applyTheme();
  return { get, element, button, api, report, passwordToggle };
})();
`;
const page = (body: string, script: string, login = false) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="same-origin">${login ? '<meta name="robots" content="noindex,nofollow"><title>Notes · 写作台</title>' : '<title>Desk 管理控制台</title>'}<style>${deskStyle}</style></head>
<body>${body}${toast}<script>${commonScript}${script}</script></body></html>`;

export const kvLoginPage = page(
  `<main class="login-layout"><section class="login-card" aria-labelledby="login-title">${brand}${String.raw`
<h1 id="login-title">Notes</h1>
<p>输入访问口令继续。</p>
<form id="login-form">
  <label class="field" for="master-password">访问口令</label>
  <div class="secret-row"><input id="master-password" type="password" required autocomplete="current-password" aria-describedby="login-status">
  <button type="button" id="login-password-toggle" class="btn-ghost" aria-controls="master-password" aria-pressed="false">显示</button></div>
  <button id="login-button" class="btn-primary" type="submit">继续</button>
  <p id="login-status" class="status-line notice-error" role="status" aria-live="polite"></p>
</form></section></main>
`}`,
  String.raw`
(() => {
  const { get, api, report, passwordToggle } = desk;
  const input = get('master-password'), submit = get('login-button');
  const mask = passwordToggle(input, get('login-password-toggle'));
  get('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    submit.disabled = true;
    submit.textContent = '正在登录…';
    report('login-status', '正在登录…');
    try {
      await api('/desk/login', 'POST', { password: input.value }, false);
      input.value = '';
      mask();
      location.reload();
    } catch (error) {
      report('login-status', '口令无效。', 'error');
    } finally {
      submit.disabled = false;
      submit.textContent = '继续';
    }
  });
})();
`,
  true
);

const snapshotPanel = String.raw`
<div class="section-heading"><div><h1>订阅库</h1><p>管理远程订阅和自建节点池。</p></div></div>
<section class="card" aria-labelledby="fetch-title">
  <div class="card-head"><h2 id="fetch-title">新增订阅</h2></div>
  <form id="fetch-form" class="desk-fields">
    <label class="field">订阅名<input id="name" required autocomplete="off"></label>
    <label class="field">来源<select id="library-mode"><option value="remote">上游订阅</option><option value="manual">自建节点池</option></select></label>
    <label class="field field-wide" id="library-url-row">远程链接<span class="secret-row"><input id="source" type="password" inputmode="url" required autocomplete="off" spellcheck="false" placeholder="粘贴完整链接"><button id="library-source-reveal" class="btn-ghost" type="button">显示</button></span></label>
    <label class="field field-wide" id="library-content-row" hidden>节点内容<textarea id="library-content" rows="6" spellcheck="false" placeholder="粘贴多行 vless://、hy2:// 或 YAML proxies"></textarea></label>
    <label class="field field-wide" id="library-userinfo-row" hidden>Subscription-Userinfo（可选）<input id="library-userinfo" autocomplete="off" spellcheck="false"></label>
    <div id="library-interval-row" class="desk-fields field-wide">
      <label class="switch"><input id="library-local" type="checkbox" role="switch">仅本地同步</label>
      <label class="switch"><input id="library-auto" type="checkbox" role="switch">未关联档案时也自动抓取</label>
      <label class="field">抓取间隔（秒）<input id="library-interval" type="number" min="3600" step="1" value="21600" disabled></label>
    </div>
    <label class="field">订阅专属密码（可选）<input id="sub-key" type="password" maxlength="128" autocomplete="new-password" placeholder="留空则自动生成或沿用"></label>
    <div class="actions field-wide"><button id="fetch-button" class="btn-primary" type="submit">保存订阅</button>
      <button id="library-new" class="btn-secondary" type="button">新建 / 清空</button></div>
  </form>
  <p id="result" class="status-line" role="status" aria-live="polite"></p>
  <div id="link-panel" class="permanent" hidden><strong>永久订阅链接</strong><a id="permanent-link" rel="noreferrer"></a>
    <div class="actions"><button id="copy-button" class="btn-secondary" type="button">复制永久链接</button><small id="copy-status" class="status-line" role="status"></small></div>
  </div>
</section>
<dialog id="library-sync-dialog" class="card" aria-labelledby="library-sync-title">
  <form id="library-sync-form" class="stack">
    <div class="card-head"><h2 id="library-sync-title">本地同步</h2><button id="library-sync-close" type="button" class="btn-ghost">关闭</button></div>
    <label class="field">原始订阅正文<textarea id="library-sync-content" rows="7" required spellcheck="false"></textarea></label>
    <label class="field">Subscription-Userinfo 响应头<input id="library-sync-userinfo" autocomplete="off" spellcheck="false" placeholder="upload=…; download=…; total=…; expire=…"></label>
    <label class="field">同步接口<input id="library-sync-url" readonly></label>
    <div class="actions"><button id="library-sync-submit" class="btn-primary" type="submit">上报并固化</button>
      <button id="library-sync-key" class="btn-secondary" type="button">生成并复制同步密钥</button></div>
    <p id="library-sync-status" class="status-line" role="status"></p>
  </form>
</dialog>
<section id="subscriptions-panel" aria-labelledby="snapshot-title">
  <div class="card-head"><div><h2 id="snapshot-title">已存订阅</h2><p id="list-status" class="status-line" role="status"></p></div>
  <button id="refresh-list" class="btn-secondary" type="button">刷新列表</button></div>
  <div class="actions library-toolbar" role="group" aria-label="订阅批量操作">
    <label class="library-select"><input id="library-select-all" type="checkbox" disabled>全选</label>
    <span id="library-selected" class="hint">已选 0 项</span>
    <button id="library-fetch-batch" class="btn-primary" type="button" disabled>一键抓取</button>
    <button id="library-delete-batch" class="btn-danger" type="button" disabled>一键删除</button>
    <small class="hint">未勾选时抓取全部可抓取订阅</small>
  </div>
  <p id="library-batch-status" class="status-line" role="status" aria-live="polite"></p>
  <div id="subscription-list" class="subscription-grid library-rows"></div>
  <button id="library-load-more" type="button" class="btn-secondary" hidden>加载更多</button>
</section>
`;

const monitorPanel = `${
  String.raw`
<div class="section-heading"><div><h1>监控与安全</h1><p>查看订阅巡检结果，管理通知和登录密码。</p></div></div>
<section class="card" aria-labelledby="monitor-title">
  <div class="card-head"><div><h2 id="monitor-title">订阅健康巡检</h2><p>仅统计已启用档案中的已启用槽位。</p></div></div>
  <div class="inspection-toolbar">
    <button id="monitor-refresh" class="btn-primary" type="button">立即手动检测</button>
    <label class="switch"><input id="inspection-enabled" type="checkbox" role="switch" checked>定时自动检测</label>
    <label class="inspection-cycle">巡检周期<select id="inspection-cycle"><option value="1">每 1 小时</option><option value="6" selected>每 6 小时</option><option value="12">每 12 小时</option><option value="24">每 24 小时</option></select></label>
  </div>
  <div class="inspection-dates" aria-live="polite"><span>上次检测 <b id="inspection-last">–</b></span><span>上次自动检测 <b id="inspection-last-auto">–</b></span><span>下次自动检测 <b id="inspection-next">–</b></span></div>
  <div id="status-overview" aria-live="polite"></div>
  <p id="monitor-status" class="status-line" role="status"></p>
</section>
<div class="monitor-grid">
    ` +
  deskAlertsPanel +
  String.raw`
<section class="card" aria-labelledby="password-title">
  <div class="card-head"><div><h2 id="password-title">修改主密码</h2><p>密码更改后，当前会话将自动更新。</p></div></div>
  <form id="password-form" class="stack">
    <label class="field">当前主密码<input id="current-password" type="password" required autocomplete="current-password"></label>
    <label class="field">新主密码<input id="new-password" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label>
    <label class="field">确认新密码<input id="confirm-password" type="password" required minlength="8" maxlength="128" autocomplete="new-password"></label>
    <div class="actions"><button id="password-button" class="btn-primary" type="submit">更新主密码</button></div>
  </form>
  <p id="password-status" class="status-line" role="status" aria-live="polite"></p>
</section></div>
    ` +
  deskSecurityPanel
}<details class="card advanced"><summary>高级：分组规则自测</summary><div class="advanced-content">${deskRulePanel}</div></details>`;

const shell = `${
  String.raw`
<header class="topbar">
  <div class="layout topbar-inner">
    <div class="brand">
    ` +
  brand +
  String.raw`
      <div><div class="brand-name">Desk 管理控制台</div>
        <div class="health-strip" id="desk-health" aria-label="全局订阅健康状态">
          <span class="health-count" data-health="HEALTHY">正常 <b id="health-healthy">–</b></span>
          <span class="health-count" data-health="WARNING">预警 <b id="health-warning">–</b></span>
          <span class="health-count" data-health="INVALID">失效 <b id="health-invalid">–</b></span>
          <span class="health-count" data-health="PENDING">未检测 <b id="health-pending">–</b></span>
        </div>
      </div>
    </div>
    <nav class="tabs" aria-label="功能分区" role="tablist">
    ` +
  tabButtons +
  String.raw`
    </nav>
    <div class="topbar-actions">
      <button id="status-refresh" class="btn-secondary" type="button">立即检测</button>
      <button id="theme-toggle" class="btn-ghost icon-btn" type="button" aria-label="切换主题" aria-pressed="false"><span class="theme-icon" aria-hidden="true">☾</span></button>
      <button id="logout-button" class="btn-ghost" type="button">退出登录</button>
    </div>
  </div>
</header>
<main class="layout workspace">
  <div id="desk-alert-banner" aria-label="订阅巡检告警" role="region" hidden></div>
  <p id="desk-status" class="status-line" role="status" aria-live="polite"></p>
    ` +
  view('profiles', deskProfilePanel) +
  view('snapshots', snapshotPanel) +
  view('rules', deskTemplatesPanel) +
  view('monitor', monitorPanel)
}</main>${deskUtilityDialogs}`;

export const kvPage = page(
  shell,
  String.raw`
(() => {
  const { get, element, button, api, report, passwordToggle } = desk;
  const tabs = Array.from(document.querySelectorAll('[data-desk-tab]'));
  function selectTab(name, { historyEntry = false, focus = false, scroll = false } = {}) {
    const selected = tabs.find(tab => tab.dataset.deskTab === name) ?? tabs[0];
    if (!selected) return;
    for (const tab of tabs) {
      const current = tab === selected;
      tab.setAttribute('aria-selected', String(current));
      tab.tabIndex = current ? 0 : -1;
      get(tab.getAttribute('aria-controls')).hidden = !current;
    }
    if (historyEntry && location.hash !== '#' + selected.dataset.deskTab) history.pushState(null, '', '#' + selected.dataset.deskTab);
    globalThis.dispatchEvent(new Event('desk-tab-changed'));
    if (scroll) globalThis.scrollTo?.({ top: 0 });
    if (focus) selected.focus();
  }
  const syncTab = () => selectTab(location.hash.slice(1).replace(/^view-/, ''));
  for (const [index, tab] of tabs.entries()) {
    tab.addEventListener('click', () => selectTab(tab.dataset.deskTab, { historyEntry: true, scroll: true }));
    tab.addEventListener('keydown', event => {
      const next = { ArrowLeft: (index + tabs.length - 1) % tabs.length, ArrowRight: (index + 1) % tabs.length,
        Home: 0, End: tabs.length - 1 }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      selectTab(tabs[next].dataset.deskTab, { historyEntry: true, focus: true, scroll: true });
    });
  }
  globalThis.addEventListener('hashchange', syncTab);
  globalThis.addEventListener('popstate', syncTab);
  desk.selectTab = selectTab;
  syncTab();

  const permanentLink = (name, key) => new URL('/assets/' + encodeURIComponent(name) + '.js?v=' + encodeURIComponent(key), location.origin).href;
  const formatDate = value => value ? new Date(value).toLocaleString('zh-CN') : '未提供';
  const formatBytes = value => value == null ? '未知' : (value / 1024 ** 3).toFixed(2) + ' GiB';
  desk.formatBytes = formatBytes;
  desk.snapshots = [];
  const selectedPools = new Set(), pendingPools = new Set();
  const poolPath = name => '/desk/sub/' + encodeURIComponent(name);
  const canFetchPool = item => item.mode === 'remote' && !item.localOnly;
  const poolsSelected = () => desk.snapshots.filter(item => selectedPools.has(item.name));
  let batchBusy = false, listLoading = false;
  let lastLink;
  function showPermanentLink(name, key) {
    lastLink = { name, key };
    const anchor = get('permanent-link');
    anchor.href = anchor.textContent = permanentLink(name, key);
    get('link-panel').hidden = false;
  }
  async function copyLink(name, key, statusId) {
    if (!key) { report(statusId, '此订阅暂无可复制的访问密码。', 'error'); return; }
    try {
      await navigator.clipboard.writeText(permanentLink(name, key));
      report(statusId, '永久链接已复制。', 'success');
    } catch {
      report(statusId, '复制失败，请检查浏览器的剪贴板权限。', 'error');
    }
  }
  function updateBatchControls() {
    const selected = poolsSelected();
    const count = selected.length;
    const selectAll = get('library-select-all');
    const items = desk.snapshots;
    const busy = batchBusy || pendingPools.size > 0;
    selectAll.disabled = batchBusy || !items.length;
    selectAll.checked = items.length > 0 && count === items.length;
    selectAll.indeterminate = count > 0 && count < items.length;
    get('refresh-list').disabled = batchBusy || listLoading;
    get('library-selected').textContent = '已选 ' + count + ' 项';
    get('library-fetch-batch').disabled = busy || !(count ? selected : items).some(canFetchPool);
    get('library-delete-batch').disabled = busy || !count;
    for (const input of get('subscription-list').querySelectorAll('[data-pool-select]')) {
      input.checked = selectedPools.has(input.dataset.poolSelect);
      input.disabled = batchBusy;
    }
  }
  async function changePool(name, deleting) {
    pendingPools.add(name);
    updateBatchControls();
    try {
      await api(poolPath(name) + (deleting ? '' : '/refresh'), deleting ? 'DELETE' : 'POST');
    } finally {
      pendingPools.delete(name);
      updateBatchControls();
    }
  }
  function removeSnapshot(name) {
    for (const card of get('subscription-list').querySelectorAll('[data-stored-subscription]')) {
      if (card.dataset.storedSubscription === name) card.remove();
    }
    desk.snapshots = desk.snapshots.filter(item => item.name !== name);
    selectedPools.delete(name);
    if (lastLink?.name === name) {
      lastLink = undefined;
      get('link-panel').hidden = true;
    }
  }
  async function runSnapshotBatch(deleting) {
    if (batchBusy || pendingPools.size) return;
    const selected = poolsSelected();
    const candidates = deleting || selected.length ? selected : desk.snapshots;
    const items = deleting ? candidates : candidates.filter(canFetchPool);
    if (!items.length) return;
    const action = deleting ? '删除' : '抓取';
    if (deleting && !confirm('确定删除选中的 ' + items.length + ' 个订阅？\n' + items.map(item => item.name).join('、') + '\n档案正在使用的订阅会保留。')) return;

    batchBusy = true;
    updateBatchControls();
    const failures = [];
    try {
      for (const [index, item] of items.entries()) {
        report('library-batch-status', '正在' + action + '（' + (index + 1) + '/' + items.length + '）' + item.name);
        try {
          await changePool(item.name, deleting);
          if (deleting) removeSnapshot(item.name);
        } catch (error) { failures.push(item.name + '（' + error.message + '）'); }
      }
      if (deleting) {
        updateListCount();
        globalThis.dispatchEvent(new Event('desk-snapshots-loaded'));
      } else {
        await refreshList();
      }
      const skipped = candidates.length - items.length;
      const summary = action + '成功 ' + (items.length - failures.length) + ' 项'
        + (skipped ? '，跳过 ' + skipped + ' 项' : '')
        + (failures.length ? '，失败 ' + failures.length + ' 项。' + failures.join('、') : '。');
      report('library-batch-status', summary, failures.length ? 'error' : 'success');
    } finally {
      batchBusy = false;
      updateBatchControls();
    }
  }
  function snapshotCard(item) {
    const card = element('article', '', 'card snapshot-card');
    card.setAttribute('data-stored-subscription', item.name);
    const title = element('div', '', 'library-select');
    const select = element('input');
    select.type = 'checkbox';
    select.dataset.poolSelect = item.name;
    select.setAttribute('aria-label', '选择订阅 ' + item.name);
    select.addEventListener('change', () => {
      if (select.checked) selectedPools.add(item.name);
      else selectedPools.delete(item.name);
      updateBatchControls();
    });
    title.append(select, element('h3', item.name));
    const sourceInfo = element('small', (item.nodes ?? 0) + ' 个有效节点 · ' + (item.localOnly ? '仅本地同步'
      : item.mode === 'remote' ? item.sourceLabel ?? '上游订阅' : '自建节点池'));
    const identity = element('div', '', 'library-identity');
    identity.append(title, sourceInfo);
    const path = poolPath(item.name);
    const schedule = element('div', '', 'library-schedule');
    if (item.health?.state) {
      const health = element('span', { HEALTHY: '正常', WARNING: '预警', INVALID: '失效' }[item.health.state], 'pill health-dot');
      health.dataset.health = item.health.state; schedule.append(health);
    }
    const attempt = { SUCCESS: '抓取成功', FAILED: '抓取失败', LOCAL_REQUIRED: '等待本地同步', PENDING: '尚未固化' }[item.fetchState];
    schedule.append(element('small', attempt + ' · ' + formatDate(item.lastAttemptAt)));
    if (item.health?.reasons?.length) schedule.append(element('small', item.health.reasons.join(' · ')));

    const quota = element('div', '', 'quota'), quotaRow = element('div', '', 'quota-row');
    const percent = item.remainingPercent == null ? null : Math.round(item.remainingPercent);
    quotaRow.append(element('small', '已用 / 总量'), element('strong', formatBytes(item.usedBytes) + ' / ' + formatBytes(item.totalBytes)));
    quota.append(quotaRow);
    if (percent !== null) {
      const progress = element('progress');
      progress.max = 100; progress.value = 100 - percent;
      progress.setAttribute('aria-label', '已用流量 ' + (100 - percent) + '%');
      quota.append(progress);
    }
    const meta = element('div', '', 'snapshot-meta');
    meta.append(element('span', '剩余 ' + formatBytes(item.remainingBytes) + (percent === null ? '' : ' · ' + percent + '%'), 'pill'),
      element('span', '到期 ' + formatDate(item.expiresAt), 'pill'),
      element('span', '上次固化 ' + formatDate(item.fetchedAt), 'pill'));

    const label = element('small');
    const credentials = element('div', '', 'secret-row');
    const secret = element('input', '', 'secret-value');
    secret.readOnly = true;
    secret.autocomplete = 'off';
    secret.dataset.field = 'snapshot-password';
    function updateKey() {
      label.textContent = item.subKey ? '订阅专属密码' : '旧订阅兼容密码';
      secret.setAttribute('aria-label', label.textContent);
      secret.value = item.accessKey || '';
    }
    updateKey();
    const toggle = element('button', '', 'btn-ghost');
    toggle.type = 'button';
    const mask = passwordToggle(secret, toggle);
    credentials.append(secret, toggle);

    const change = element('form', '', 'change-inline');
    change.hidden = true;
    const next = element('input', '', 'secret-value');
    next.type = 'password'; next.autocomplete = 'new-password'; next.maxLength = 128; next.required = true;
    next.placeholder = '输入新的订阅专属密码';
    next.setAttribute('aria-label', '新的订阅专属密码');
    const save = element('button', '保存新密码', 'btn-primary');
    save.type = 'submit';
    change.append(next, save);
    change.addEventListener('submit', async event => {
      event.preventDefault();
      save.disabled = true;
      try {
        if (!next.value) throw new Error('请填写新的订阅密码。');
        const data = await api('/desk/sub/' + encodeURIComponent(item.name) + '/password', 'POST', { newPassword: next.value });
        item.accessKey = data.accessKey; item.subKey = data.subKey;
        updateKey(); mask(); next.value = ''; change.hidden = true;
        if (!get('link-panel').hidden && lastLink?.name === item.name) showPermanentLink(item.name, item.accessKey);
        report('list-status', '密码已更新：' + item.name, 'success');
        edit.focus();
      } catch (error) {
        report('list-status', '修改失败：' + error.message, 'error');
      } finally { save.disabled = false; }
    });

    const actions = element('div', '', 'actions');
    const edit = button('改密', 'ghost', () => {
      change.hidden = !change.hidden;
      if (!change.hidden) next.focus();
    });
    const remove = button('删除', 'danger', async () => {
      if (batchBusy || pendingPools.has(item.name)) return;
      if (!confirm('确定删除订阅「' + item.name + '」？')) return;
      remove.disabled = true;
      try {
        await changePool(item.name, true);
        removeSnapshot(item.name);
        updateListCount();
        updateBatchControls();
        globalThis.dispatchEvent(new Event('desk-snapshots-loaded'));
        report('list-status', '已删除：' + item.name, 'success');
      } catch (error) { report('list-status', '删除失败：' + error.message, 'error'); }
      finally { remove.disabled = false; }
    });
    const fetchNow = button('立即抓取（更新节点与流量）', 'primary', async () => {
      if (batchBusy || pendingPools.has(item.name)) return;
      fetchNow.disabled = true;
      try {
        await changePool(item.name, false);
        await refreshList();
        report('list-status', '已更新：' + item.name, 'success');
      } catch (error) {
        await refreshList();
        report('list-status', error.message, 'error');
      } finally { fetchNow.disabled = false; }
    });
    if (canFetchPool(item)) actions.append(fetchNow);
    actions.append(button('本地同步', item.localOnly ? 'primary' : 'secondary', () => openSync(item)),
      button('编辑来源', 'secondary', async () => {
      try {
        const config = await api(path);
        fillLibrary(config);
        get('fetch-form').scrollIntoView({ block: 'start' });
      } catch (error) { report('list-status', error.message, 'error'); }
    }));
    const traffic = element('div', '', 'library-traffic'); traffic.append(quota, meta);
    const manage = element('details', '', 'library-manage');
    manage.append(element('summary', '订阅链接与管理'));
    if (item.accessKey) {
      const keyPanel = element('div', '', 'library-key'); keyPanel.append(label, credentials, change);
      const keyActions = element('div', '', 'actions');
      keyActions.append(button('复制链接', 'secondary', () => copyLink(item.name, item.accessKey, 'list-status')),
        button('二维码', 'ghost', () => desk.showQr(permanentLink(item.name, item.accessKey), 'list-status')), edit, remove);
      manage.append(keyPanel, keyActions);
    } else manage.append(remove);
    card.append(identity, schedule, traffic, actions, manage);
    return card;
  }
  function updateListCount() {
    const list = get('subscription-list');
    const count = list.querySelectorAll('[data-stored-subscription]').length;
    if (!count) list.replaceChildren(element('p', '暂无固化订阅。可在上方粘贴上游链接保存。', 'hint'));
    report('list-status', count ? '共 ' + count + ' 个订阅。' : '暂无已存订阅。');
  }
  let refreshVersion = 0;
  let libraryCursor = '';
  async function refreshList(append = false) {
    const version = ++refreshVersion;
    listLoading = true;
    updateBatchControls();
    report('list-status', '正在加载…');
    try {
      const data = await api('/desk/list?limit=50' + (append && libraryCursor ? '&cursor=' + encodeURIComponent(libraryCursor) : ''));
      if (version !== refreshVersion) return;
      libraryCursor = data.cursor || '';
      get('library-load-more').hidden = data.list_complete !== false;
      const items = Array.isArray(data.subscriptions) ? data.subscriptions : [];
      if (append) items.unshift(...(desk.snapshots || []));
      desk.snapshots = [...new Map(items.map(item => [item.name, item])).values()];
      const available = new Set(items.map(item => item.name));
      for (const name of selectedPools) if (!available.has(name)) selectedPools.delete(name);
      get('subscription-list').replaceChildren(...items.map(snapshotCard));
      updateListCount();
      updateBatchControls();
      globalThis.dispatchEvent(new Event('desk-snapshots-loaded'));
    } catch (error) {
      if (version === refreshVersion) report('list-status', '加载失败：' + error.message, 'error');
    } finally {
      if (version === refreshVersion) {
        listLoading = false;
        updateBatchControls();
      }
    }
  }
  desk.refreshSnapshots = () => refreshList();
  get('library-load-more').addEventListener('click', () => { if (!listLoading) refreshList(true); });
  const syncDialog = get('library-sync-dialog');
  let syncPool;
  function openSync(item) {
    syncPool = item.name;
    get('library-sync-title').textContent = '本地同步 · ' + syncPool;
    get('library-sync-form').reset();
    get('library-sync-url').value = new URL('/desk/sub/' + encodeURIComponent(syncPool) + '/sync', location.origin).href;
    report('library-sync-status', '');
    syncDialog.showModal();
  }
  desk.openPoolSync = openSync;
  get('library-sync-close').addEventListener('click', () => syncDialog.close());
  syncDialog.addEventListener('close', () => get('library-sync-form').reset());
  get('library-sync-form').addEventListener('submit', async event => {
    event.preventDefault();
    const submit = get('library-sync-submit');
    submit.disabled = true;
    try {
      const path = '/desk/sub/' + encodeURIComponent(syncPool);
      await api(path + '/sync', 'POST', get('library-sync-content').value, true, {
        'Content-Type': 'text/plain;charset=UTF-8', 'Subscription-Userinfo': get('library-sync-userinfo').value.trim()
      });
      syncDialog.close();
      await refreshList();
      report('list-status', '节点与流量已固化。', 'success');
    } catch (error) { report('library-sync-status', error.message, 'error'); }
    finally { submit.disabled = false; }
  });
  get('library-sync-key').addEventListener('click', async () => {
    if (!confirm('生成后，旧的本地同步密钥将失效。继续？')) return;
    const control = get('library-sync-key');
    control.disabled = true;
    try {
      const path = '/desk/sub/' + encodeURIComponent(syncPool) + '/sync';
      const { token } = await api(path + '-key', 'POST');
      await navigator.clipboard.writeText(token);
      report('library-sync-status', '已复制同步密钥。请通过 X-Pool-Sync-Key 请求头上报。', 'success');
    } catch (error) { report('library-sync-status', error.message, 'error'); }
    finally { control.disabled = false; }
  });
  get('library-select-all').addEventListener('change', event => {
    selectedPools.clear();
    if (event.target.checked) for (const item of desk.snapshots) selectedPools.add(item.name);
    updateBatchControls();
  });
  get('library-fetch-batch').addEventListener('click', () => runSnapshotBatch(false));
  get('library-delete-batch').addEventListener('click', () => runSnapshotBatch(true));
  get('refresh-list').addEventListener('click', () => { if (!batchBusy) return refreshList(); });
  refreshList();
  function updateLibraryForm() {
    const manual = get('library-mode').value === 'manual';
    get('library-url-row').hidden = manual;
    get('library-content-row').hidden = !manual;
    get('library-userinfo-row').hidden = !manual;
    get('library-interval-row').hidden = manual;
    get('source').required = !manual;
    get('library-content').required = manual;
    get('library-auto').disabled = manual || get('library-local').checked;
    get('library-interval').disabled = get('library-auto').disabled || !get('library-auto').checked;
  }
  const hideSource = passwordToggle(get('source'), get('library-source-reveal'));
  function fillLibrary(data = {}) {
    get('name').value = data.name ?? '';
    get('name').readOnly = !!data.name;
    get('fetch-title').textContent = data.name ? '修改订阅' : '新增订阅';
    get('library-mode').value = data.mode ?? 'remote';
    get('source').value = data.url ?? '';
    hideSource();
    get('library-content').value = data.content ?? '';
    get('library-userinfo').value = data.userinfo ?? '';
    get('library-local').checked = !!data.localOnly;
    get('library-auto').checked = !!data.autoRefresh;
    get('library-interval').value = data.intervalSeconds ?? 21600;
    get('sub-key').value = '';
    updateLibraryForm();
  }
  get('library-mode').addEventListener('change', updateLibraryForm);
  get('library-auto').addEventListener('change', updateLibraryForm);
  get('library-local').addEventListener('change', updateLibraryForm);
  get('library-new').addEventListener('click', () => { fillLibrary(); get('name').focus(); });
  updateLibraryForm();
  get('fetch-form').addEventListener('submit', async event => {
    event.preventDefault();
    const name = get('name').value.trim(), mode = get('library-mode').value || 'remote';
    get('fetch-button').disabled = true; get('link-panel').hidden = true;
    report('result', '正在保存…'); report('copy-status', '');
    try {
      const source = mode === 'manual' ? { content: get('library-content').value, userinfo: get('library-userinfo').value }
        : { url: get('source').value.trim(), autoRefresh: get('library-auto').checked,
            localOnly: get('library-local').checked, intervalSeconds: Number(get('library-interval').value || 21600) };
      const data = await api('/desk/sub/' + encodeURIComponent(name), 'PUT', { mode, ...source, subKey: get('sub-key').value || undefined });
      if (data.accessKey) showPermanentLink(name, data.accessKey);
      get('sub-key').value = '';
      report('result', data.nodes ? '已保存 · ' + data.nodes + ' 个有效节点' : '来源已保存。请从列表使用本地同步。', 'success');
      await refreshList();
    } catch (error) { report('result', '保存失败：' + error.message, 'error'); }
    finally { get('fetch-button').disabled = false; }
  });
  get('copy-button').addEventListener('click', () => {
    if (lastLink) return copyLink(lastLink.name, lastLink.key, 'copy-status');
  });
  get('logout-button').addEventListener('click', async () => {
    try { await api('/desk/logout', 'POST'); location.reload(); }
    catch (error) { report('desk-status', error.message, 'error'); }
  });
  get('password-form').addEventListener('submit', async event => {
    event.preventDefault();
    get('password-button').disabled = true;
    try {
      const newPassword = get('new-password').value, confirmPassword = get('confirm-password').value;
      if (newPassword !== confirmPassword) throw new Error('两次新密码不一致');
      await api('/desk/password', 'POST', { oldPassword: get('current-password').value, newPassword, confirmPassword });
      for (const id of ['current-password', 'new-password', 'confirm-password']) get(id).value = '';
      report('password-status', '主密码已更新，当前登录已刷新。', 'success');
    } catch (error) { report('password-status', error.message, 'error'); }
    finally { get('password-button').disabled = false; }
  });
})();
    ` +
  deskProfileScript +
  deskQrScript +
  deskToolsScript
);
