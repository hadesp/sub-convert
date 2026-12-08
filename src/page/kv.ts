const style = String.raw`
*{box-sizing:border-box}body{margin:0;background:#f5f6f7;color:#20252b;font:16px/1.6 system-ui,sans-serif}
main{max-width:760px;margin:5vh auto;padding:28px;background:white;border:1px solid #e1e5e8;border-radius:12px}
h1{font-size:24px;margin:0}h2{font-size:20px}header{display:flex;align-items:center;justify-content:space-between;gap:12px}
section{margin-top:24px;padding-top:12px;border-top:1px solid #e1e5e8}label{display:block;margin:14px 0 5px}
input{display:block;width:100%;padding:10px;border:1px solid #bcc5ce;border-radius:6px;font:inherit}
input:focus{outline:2px solid #168176;outline-offset:2px}button{padding:10px 15px;border:0;border-radius:6px;background:#136f65;color:white;font:inherit;cursor:pointer}
button:disabled{opacity:.55;cursor:wait}form>button{margin-top:18px}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.7 ui-monospace,monospace}
a{display:block;margin:10px 0;overflow-wrap:anywhere;color:#136f65}small{display:block;color:#65717b}article{padding:14px;margin-top:12px;border:1px solid #e1e5e8;border-radius:6px;overflow-wrap:anywhere}
.actions{display:flex;gap:8px;flex-wrap:wrap;margin-top:12px}.danger{background:#a12c35}@media(max-width:800px){main{margin:16px 10px;padding:20px}}
`;
const page = (title: string, body: string, script: string) => `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><title>${title}</title><style>${style}</style></head>
<body><main>${body}</main><script>${script}</script></body></html>`;

export const kvLoginPage = page('管理登录', String.raw`
<h1>管理登录</h1><form id="login-form">
<label for="master-password">主密码</label><input id="master-password" type="password" required autocomplete="current-password">
<button id="login-button" type="submit">登录</button></form><pre id="login-status" role="status" aria-live="polite"></pre>
`, String.raw`
(() => {
  try { localStorage.removeItem('sub-convert-kv-admin-key'); } catch {}
  const get = id => document.getElementById(id);
  get('login-form').addEventListener('submit', async event => {
    event.preventDefault(); get('login-button').disabled = true; get('login-status').textContent = '正在登录…';
    try {
      const response = await fetch('/kv/login', { method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: get('master-password').value }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || '登录失败');
      get('master-password').value = ''; location.reload();
    } catch (error) { get('login-status').textContent = error.message || '登录失败'; }
    finally { get('login-button').disabled = false; }
  });
})();
`);

export const kvPage = page('订阅管理', String.raw`
<header><h1>订阅管理</h1><button id="logout-button" type="button">退出登录</button></header>
<section><h2>新增 / 刷新订阅</h2><form id="fetch-form">
<label for="name">订阅名</label><input id="name" value="sanyuan" required autocomplete="off">
<label for="source">临时订阅链接</label><input id="source" type="url" required autocomplete="off" spellcheck="false" placeholder="原样粘贴完整链接">
<label for="sub-key">订阅专属密码（可选）</label><input id="sub-key" type="password" maxlength="128" autocomplete="new-password" placeholder="留空：新订阅自动生成，已有订阅保持原密码">
<button id="fetch-button" type="submit">一键抓取固化</button></form><pre id="result" role="status" aria-live="polite"></pre>
<div id="link-panel" hidden><strong>永久订阅链接</strong><a id="permanent-link" rel="noreferrer"></a><button id="copy-button" type="button">一键复制</button><small id="copy-status" role="status"></small></div></section>
<section id="subscriptions-panel"><h2>已存订阅</h2><button id="refresh-list" type="button">刷新列表</button><small id="list-status" role="status"></small><div id="subscription-list"></div></section>
<section><h2>修改主密码</h2><form id="password-form">
<label for="current-password">当前主密码</label><input id="current-password" type="password" required autocomplete="current-password">
<label for="new-password">新主密码</label><input id="new-password" type="password" required minlength="8" maxlength="128" autocomplete="new-password">
<label for="confirm-password">确认新密码</label><input id="confirm-password" type="password" required minlength="8" maxlength="128" autocomplete="new-password">
<button id="password-button" type="submit">更新主密码</button></form><pre id="password-status" role="status" aria-live="polite"></pre></section>
`, String.raw`
(() => {
  try { localStorage.removeItem('sub-convert-kv-admin-key'); } catch {}
  const get = id => document.getElementById(id);
  const permanentLink = (name, key) => new URL('/kv/sub/' + encodeURIComponent(name) + '?key=' + encodeURIComponent(key), location.origin).href;
  async function api(path, options = {}) {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', redirect: 'error', ...options });
    const data = await response.json();
    if (!response.ok) {
      if (response.status === 401) location.reload();
      throw new Error(data.message || 'HTTP ' + response.status);
    }
    return data;
  }
  const jsonPost = data => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
  async function refreshList() {
    get('refresh-list').disabled = true; get('list-status').textContent = '正在加载…';
    try {
      const data = await api('/kv/list');
      const items = Array.isArray(data.subscriptions) ? data.subscriptions : [];
      get('subscription-list').replaceChildren();
      for (const item of items) {
        const card = document.createElement('article');
        const title = document.createElement('strong'); title.textContent = item.name; card.append(title);
        const detail = document.createElement('small');
        const remaining = item.remainingBytes == null ? '未知' : (item.remainingBytes / 1024 ** 3).toFixed(2) + ' GB';
        const expiry = item.expiresAt ? new Date(item.expiresAt).toLocaleString('zh-CN') : '未提供';
        const updated = item.updatedAt ? new Date(item.updatedAt).toLocaleString('zh-CN') : '未提供';
        detail.textContent = '大小：' + item.bytes + ' bytes ｜ 剩余：' + remaining + ' ｜ 到期：' + expiry + ' ｜ 更新：' + updated; card.append(detail);
        const label = document.createElement('small'); label.textContent = item.subKey ? '订阅专属密码' : '旧订阅兼容密码'; card.append(label);
        const secret = document.createElement('input'); secret.type = 'text'; secret.readOnly = true; secret.value = item.accessKey || ''; card.append(secret);
        const next = document.createElement('input'); next.type = 'password'; next.autocomplete = 'new-password'; next.maxLength = 128; next.placeholder = '输入新的订阅专属密码'; card.append(next);
        const actions = document.createElement('div'); actions.className = 'actions';
        const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = '复制永久链接';
        copy.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(permanentLink(item.name, item.accessKey)); get('list-status').textContent = '已复制：' + item.name; }
          catch { get('list-status').textContent = '复制失败，请稍后重试。'; }
        });
        const change = document.createElement('button'); change.type = 'button'; change.textContent = '修改订阅密码';
        change.addEventListener('click', async () => {
          change.disabled = true;
          try {
            if (!next.value) throw new Error('请填写新的订阅密码');
            const data = await api('/kv/sub/' + encodeURIComponent(item.name) + '/password', jsonPost({ newPassword: next.value }));
            item.accessKey = data.accessKey; item.subKey = data.subKey; secret.value = data.subKey; next.value = ''; label.textContent = '订阅专属密码';
            get('list-status').textContent = '密码已更新：' + item.name;
          } catch (error) { get('list-status').textContent = '修改失败：' + error.message; }
          finally { change.disabled = false; }
        });
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'danger'; remove.textContent = '删除';
        remove.addEventListener('click', async () => {
          if (!confirm('确定删除订阅「' + item.name + '」？')) return;
          remove.disabled = true;
          try { await api('/kv/sub/' + encodeURIComponent(item.name), { method: 'DELETE' }); card.remove(); get('list-status').textContent = '已删除：' + item.name; }
          catch (error) { get('list-status').textContent = '删除失败：' + error.message; }
          finally { remove.disabled = false; }
        });
        actions.append(copy, change, remove); card.append(actions); get('subscription-list').append(card);
      }
      get('list-status').textContent = items.length ? '共 ' + items.length + ' 个订阅。' : '暂无已存订阅。';
    } catch (error) { get('list-status').textContent = '加载失败：' + error.message; }
    finally { get('refresh-list').disabled = false; }
  }
  get('refresh-list').addEventListener('click', refreshList); refreshList();
  get('fetch-form').addEventListener('submit', async event => {
    event.preventDefault(); const name = get('name').value.trim(); get('fetch-button').disabled = true;
    get('result').textContent = '正在抓取…'; get('link-panel').hidden = true; get('copy-status').textContent = '';
    try {
      const data = await api('/kv/fetch', jsonPost({ name, url: get('source').value.trim(), subKey: get('sub-key').value }));
      get('result').textContent = '固化成功\n节点数：' + data.nodes + '\n字节数：' + data.bytes;
      const link = permanentLink(name, data.accessKey); get('permanent-link').href = link; get('permanent-link').textContent = link;
      get('link-panel').hidden = false; get('sub-key').value = ''; await refreshList();
    } catch (error) { get('result').textContent = '抓取失败：' + error.message; }
    finally { get('fetch-button').disabled = false; }
  });
  get('copy-button').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(get('permanent-link').href); get('copy-status').textContent = '已复制。'; }
    catch { get('copy-status').textContent = '复制失败，请选中上方链接手动复制。'; }
  });
  get('logout-button').addEventListener('click', async () => {
    try { await api('/kv/logout', { method: 'POST' }); location.reload(); }
    catch (error) { get('list-status').textContent = error.message; }
  });
  get('password-form').addEventListener('submit', async event => {
    event.preventDefault(); get('password-button').disabled = true;
    try {
      if (get('new-password').value !== get('confirm-password').value) throw new Error('两次新密码不一致');
      await api('/kv/password', jsonPost({ oldPassword: get('current-password').value, newPassword: get('new-password').value, confirmPassword: get('confirm-password').value }));
      for (const id of ['current-password', 'new-password', 'confirm-password']) get(id).value = '';
      get('password-status').textContent = '主密码已更新，当前登录已刷新。';
    } catch (error) { get('password-status').textContent = error.message; }
    finally { get('password-button').disabled = false; }
  });
})();
`);
