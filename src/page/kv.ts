export const kvPage = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <title>订阅固化</title>
  <style>
    *{box-sizing:border-box}body{margin:0;background:#f5f6f7;color:#20252b;font:16px/1.6 system-ui,sans-serif}
    main{max-width:640px;margin:7vh auto;padding:28px;background:white;border:1px solid #e1e5e8;border-radius:12px}
    h1{margin:0 0 24px;font-size:24px}label{display:block;margin:16px 0 6px}input{display:block;width:100%;padding:11px;border:1px solid #bcc5ce;border-radius:6px;font:inherit}
    input:focus{outline:2px solid #168176;outline-offset:2px}button{padding:11px 18px;border:0;border-radius:6px;background:#136f65;color:white;font:inherit;cursor:pointer}
    button:disabled{opacity:.55;cursor:wait}form>button{margin-top:22px;width:100%}pre{white-space:pre-wrap;overflow-wrap:anywhere;font:14px/1.7 ui-monospace,monospace}
    #link-panel{margin-top:24px;padding-top:16px;border-top:1px solid #e1e5e8}a{display:block;margin:8px 0 14px;overflow-wrap:anywhere;color:#136f65}small{display:block;color:#65717b}
    #subscriptions-panel{margin-top:28px;border-top:1px solid #e1e5e8;padding-top:16px}h2{font-size:20px}
    article{margin:12px 0;padding:14px;border:1px solid #e1e5e8;border-radius:6px;overflow-wrap:anywhere}
    .actions{display:flex;gap:10px;margin-top:10px}.danger{background:#a12c35}
    @media(max-width:680px){main{margin:20px 12px;padding:22px}}
  </style>
</head>
<body>
<main>
  <h1>订阅固化</h1>
  <form id="fetch-form">
    <label for="name">订阅名</label>
    <input id="name" name="name" value="sanyuan" required autocomplete="off">
    <label for="admin-key">ADMIN_KEY</label>
    <input id="admin-key" name="key" type="password" required autocomplete="off" spellcheck="false">
    <small id="key-status">填写后自动保存在当前浏览器。</small>
    <label for="source">临时订阅链接</label>
    <input id="source" name="url" type="url" required autocomplete="off" spellcheck="false" placeholder="原样粘贴完整链接">
    <button id="fetch-button" type="submit">一键抓取固化</button>
  </form>
  <pre id="result" role="status" aria-live="polite"></pre>
  <section id="link-panel" hidden>
    <strong>永久订阅链接</strong>
    <a id="permanent-link" rel="noreferrer"></a>
    <button id="copy-button" type="button">一键复制</button>
    <small id="copy-status" role="status"></small>
  </section>
  <section id="subscriptions-panel">
    <h2>已存订阅</h2>
    <button id="refresh-list" type="button">刷新列表</button>
    <small id="list-status" role="status">填写管理密钥后可刷新列表。</small>
    <div id="subscription-list"></div>
  </section>
</main>
<script>
(() => {
  const get = id => document.getElementById(id);
  const keyInput = get('admin-key');
  const storageKey = 'sub-convert-kv-admin-key';
  function saveKey() {
    try {
      if (keyInput.value) localStorage.setItem(storageKey, keyInput.value);
      else localStorage.removeItem(storageKey);
      get('key-status').textContent = keyInput.value ? 'ADMIN_KEY 已保存在当前浏览器。' : '填写后自动保存在当前浏览器。';
    } catch {
      get('key-status').textContent = '浏览器存储不可用，本次仍可使用。';
    }
  }
  try { keyInput.value = localStorage.getItem(storageKey) || ''; } catch {}
  const permanentLink = name => new URL('/kv/sub/' + encodeURIComponent(name) + '?key=' + encodeURIComponent(keyInput.value), location.origin).href;
  keyInput.addEventListener('input', () => {
    saveKey(); get('subscription-list').replaceChildren();
    get('list-status').textContent = '密钥已变更，请刷新列表。';
  });
  async function refreshList() {
    if (!keyInput.value) { get('list-status').textContent = '请先填写 ADMIN_KEY。'; return; }
    const key = keyInput.value;
    get('refresh-list').disabled = true;
    get('list-status').textContent = '正在加载…';
    try {
      const response = await fetch('/kv/list', { headers: { Authorization: 'Bearer ' + key }, cache: 'no-store', redirect: 'error' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'HTTP ' + response.status);
      if (key !== keyInput.value) return;
      const items = Array.isArray(data.subscriptions) ? data.subscriptions : [];
      get('subscription-list').replaceChildren();
      for (const item of items) {
        const card = document.createElement('article');
        const title = document.createElement('strong'); title.textContent = item.name; card.append(title);
        const detail = document.createElement('small');
        const remaining = item.remainingBytes == null ? '未知' : (item.remainingBytes / 1024 ** 3).toFixed(2) + ' GB';
        const expiry = item.expiresAt ? new Date(item.expiresAt).toLocaleString('zh-CN') : '未提供';
        const updated = item.updatedAt ? new Date(item.updatedAt).toLocaleString('zh-CN') : '未提供';
        detail.textContent = '大小：' + item.bytes + ' bytes ｜ 剩余：' + remaining + ' ｜ 到期：' + expiry + ' ｜ 更新：' + updated;
        card.append(detail);
        const actions = document.createElement('div'); actions.className = 'actions';
        const copy = document.createElement('button'); copy.type = 'button'; copy.textContent = '复制永久链接';
        copy.addEventListener('click', async () => {
          try { await navigator.clipboard.writeText(permanentLink(item.name)); get('list-status').textContent = '已复制：' + item.name; }
          catch { get('list-status').textContent = '复制失败，请使用页面上方的永久链接。'; }
        });
        const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'danger'; remove.textContent = '删除';
        remove.addEventListener('click', async () => {
          if (!confirm('确定删除订阅「' + item.name + '」？')) return;
          remove.disabled = true;
          try {
            const response = await fetch('/kv/sub/' + encodeURIComponent(item.name), { method: 'DELETE',
              headers: { Authorization: 'Bearer ' + keyInput.value }, cache: 'no-store', redirect: 'error' });
            const data = await response.json();
            if (!response.ok) throw new Error(data.message || 'HTTP ' + response.status);
            card.remove(); get('list-status').textContent = '已删除：' + item.name;
          } catch (error) { get('list-status').textContent = '删除失败：' + error.message; }
          finally { remove.disabled = false; }
        });
        actions.append(copy, remove); card.append(actions); get('subscription-list').append(card);
      }
      get('list-status').textContent = items.length ? '共 ' + items.length + ' 个订阅。' : '暂无已存订阅。';
    } catch (error) { get('list-status').textContent = '加载失败：' + error.message; }
    finally { get('refresh-list').disabled = false; }
  }
  get('refresh-list').addEventListener('click', refreshList);
  if (keyInput.value) refreshList();
  get('fetch-form').addEventListener('submit', async event => {
    event.preventDefault();
    const name = get('name').value.trim();
    const key = keyInput.value;
    const source = get('source').value.trim();
    saveKey();
    get('fetch-button').disabled = true;
    get('result').textContent = '正在抓取…';
    get('link-panel').hidden = true;
    get('copy-status').textContent = '';
    try {
      const response = await fetch('/kv/fetch?name=' + encodeURIComponent(name) + '&url=' + encodeURIComponent(source), {
        headers: { Authorization: 'Bearer ' + key }, cache: 'no-store', redirect: 'error'
      });
      const text = await response.text();
      let data;
      try { data = JSON.parse(text); } catch { throw new Error('服务器返回了无法识别的结果（HTTP ' + response.status + '）。'); }
      if (!response.ok) throw new Error(data.message || data.error || 'HTTP ' + response.status);
      get('result').textContent = '固化成功\n节点数：' + data.nodes + '\n字节数：' + data.bytes;
      const link = new URL('/kv/sub/' + encodeURIComponent(name) + '?key=' + encodeURIComponent(key), location.origin).href;
      get('permanent-link').href = link;
      get('permanent-link').textContent = link;
      get('link-panel').hidden = false;
      await refreshList();
    } catch (error) {
      get('result').textContent = '抓取失败：' + (error instanceof Error ? error.message : '请求失败');
    } finally {
      get('fetch-button').disabled = false;
    }
  });
  get('copy-button').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(get('permanent-link').href);
      get('copy-status').textContent = '已复制。';
    } catch {
      get('copy-status').textContent = '复制失败，请选中上方链接手动复制。';
    }
  });
})();
</script>
</body>
</html>`;
