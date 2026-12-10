export const deskTemplatesPanel = String.raw`
<div class="section-heading"><div><h1>规则与模板</h1><p>这些设置只应用于档案直发。</p></div></div>
<section class="card stack" aria-labelledby="patch-title">
  <div><h2 id="patch-title">分流补丁</h2><p class="hint">按列表顺序置于生成配置的规则顶部。</p></div>
  <form id="patch-form" class="stack">
    <div id="patch-lines" class="stack"></div>
    <div class="actions"><button id="patch-add" type="button" class="btn-secondary">＋ 添加规则</button><button class="btn-primary" type="submit">保存规则</button></div>
  </form><p id="patch-status" class="status-line" role="status"></p>
</section>
<section class="card stack" aria-labelledby="ini-title">
  <h2 id="ini-title">INI 主模板在线托管</h2>
  <form id="ini-form" class="stack">
    <label class="switch"><input id="ini-enabled" type="checkbox" role="switch">启用本地编译</label>
    <label class="field">INI 文本<textarea id="ini-text" rows="14" spellcheck="false"></textarea></label>
    <div class="actions"><button class="btn-primary" type="submit">保存模板</button>
      <button id="ini-sync" type="button" class="btn-secondary">从 GitHub 同步</button>
      <button id="ini-reset" type="button" class="btn-danger">恢复默认</button></div>
  </form><p id="ini-status" class="status-line" role="status"></p>
</section>
`;

export const deskSecurityPanel = String.raw`
<section class="card stack" aria-labelledby="convert-auth-title">
  <div><h2 id="convert-auth-title">在线订阅转换（/sub）安全与加密</h2><p class="hint">在线转换始终需要请求头鉴权。可为转换客户端配置独立密钥和 Age 加密。</p></div>
  <form id="convert-auth-form" class="stack">
    <label class="switch"><input id="convert-enabled" type="checkbox" role="switch">启用专用转换设置</label>
    <div class="desk-fields">
      <label class="switch"><input id="convert-header-enabled" type="checkbox" role="switch">请求头门禁</label>
      <label class="switch"><input id="convert-age-enabled" type="checkbox" role="switch">Age 顶层加密</label>
      <label>请求头名称<input id="convert-header-name" placeholder="X-Key" autocomplete="off"></label>
      <label>独立访问密钥<input id="convert-key" type="password" autocomplete="new-password" placeholder="留空则生成或沿用密钥"></label>
      <label class="field-wide">Age 公钥<input id="convert-age-key" placeholder="age1…" autocomplete="off" spellcheck="false"></label>
    </div>
    <div class="actions"><button type="submit" class="btn-primary">保存转换设置</button>
      <button id="convert-age-generate" type="button" class="btn-secondary">生成 Age 密钥对</button>
      <button id="convert-copy-key" type="button" class="btn-secondary">复制鉴权请求头</button></div>
  </form><p id="convert-auth-status" class="status-line" role="status"></p>
</section>
<section class="card stack" aria-labelledby="audit-title">
  <div class="card-head"><div><h2 id="audit-title">访问记录</h2><p>最近 7 天内通过鉴权的拉取记录。</p></div>
  <div class="actions"><button id="audit-refresh" type="button" class="btn-secondary">刷新</button>
    <button id="audit-clear" type="button" class="btn-danger">清空</button></div></div>
  <ul id="audit-entries" class="audit-list"></ul><p id="audit-status" class="status-line" role="status"></p>
</section>
<section class="card stack" aria-labelledby="backup-title">
  <div><h2 id="backup-title">配置备份与恢复</h2><p class="hint">备份包含订阅访问密钥，请妥善保管。</p></div>
  <a class="btn-secondary backup-link" href="/desk/backup" download>下载配置备份</a>
  <form id="restore-form" class="stack">
    <div class="desk-fields">
      <label>备份文件<input id="restore-file" type="file" accept="application/json,.json" required></label>
      <label>恢复方式<select id="restore-mode"><option value="merge">合并</option><option value="replace">覆盖</option></select></label>
    </div>
    <div class="actions"><button type="submit" class="btn-primary">恢复备份</button></div>
  </form><p id="restore-status" class="status-line" role="status"></p>
</section>
`;

export const deskUtilityDialogs = String.raw`
<dialog id="age-dialog" class="card stack">
  <h2>Age 私钥</h2><p class="hint">复制到客户端。本窗口关闭后即清除。</p>
  <textarea id="age-private" rows="3" readonly aria-label="仅本地显示的 Age 私钥"></textarea>
  <div class="actions"><button id="age-copy-private" type="button" class="btn-secondary">复制私钥</button>
  <button id="age-close" type="button" class="btn-ghost">关闭</button></div>
  <p id="age-status" class="status-line" role="status"></p>
</dialog>
<dialog id="qr-dialog" class="card stack"><h2>订阅二维码</h2><div id="qr-code"></div>
  <button id="qr-close" type="button" class="btn-ghost">关闭</button></dialog>
`;

export const deskToolsScript = String.raw`
(() => {
  const { get, element, api, report, button } = desk;
  async function copy(value, id) {
    try { await navigator.clipboard.writeText(value); report(id, '已复制。', 'success'); }
    catch { report(id, '复制失败，请检查剪贴板权限。', 'error'); }
  }
  desk.copyText = copy;

  function bech32(prefix, bytes) {
    const alphabet = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l', generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
    const words = [];
    let bits = 0, buffer = 0;
    for (const byte of bytes) {
      buffer = (buffer << 8) | byte; bits += 8;
      while (bits >= 5) { bits -= 5; words.push((buffer >>> bits) & 31); }
    }
    if (bits) words.push((buffer << (5 - bits)) & 31);
    const chars = Array.from(prefix, char => char.charCodeAt(0));
    let checksum = 1;
    for (const value of [...chars.map(char => char >>> 5), 0, ...chars.map(char => char & 31), ...words, 0, 0, 0, 0, 0, 0]) {
      const top = checksum >>> 25;
      checksum = ((checksum & 0x1ffffff) << 5) ^ value;
      for (let index = 0; index < 5; index++) if ((top >>> index) & 1) checksum ^= generators[index];
    }
    checksum ^= 1;
    for (let index = 5; index >= 0; index--) words.push((checksum >>> (index * 5)) & 31);
    return prefix + '1' + words.map(word => alphabet[word]).join('');
  }
  const base64Bytes = text => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), letter => letter.charCodeAt(0));
  desk.generateAgeKey = async (id, feedback) => {
    try {
      const keypair = await crypto.subtle.generateKey({ name: 'X25519' }, true, ['deriveBits']);
      const [raw, secret] = await Promise.all([crypto.subtle.exportKey('raw', keypair.publicKey), crypto.subtle.exportKey('jwk', keypair.privateKey)]);
      const publicKey = bech32('age', new Uint8Array(raw));
      const secretBytes = base64Bytes(secret.d);
      get(id).value = publicKey;
      get('age-private').value = bech32('age-secret-key-', secretBytes).toUpperCase();
      secretBytes.fill(0);
      report('age-status', '');
      get('age-dialog').showModal();
      report(feedback, '公钥已填入当前表单。', 'success');
    } catch { report(feedback, '当前浏览器无法生成 Age 密钥。', 'error'); }
  };
  get('age-close').addEventListener('click', () => get('age-dialog').close());
  get('age-dialog').addEventListener('close', () => { get('age-private').value = ''; });
  get('age-copy-private').addEventListener('click', () => copy(get('age-private').value, 'age-status'));

  desk.showQr = (value, feedback) => {
    try {
      const qr = qrcode(0, 'M');
      qr.addData(value, 'Byte'); qr.make();
      const size = qr.getModuleCount();
      // The vector path is built from matrix coordinates, never from user markup.
      const url = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(url, 'svg');
      svg.setAttribute('viewBox', '0 0 ' + (size + 8) + ' ' + (size + 8));
      svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', '订阅二维码');
      let modules = '';
      for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        if (qr.isDark(y, x)) modules += 'M' + (x + 4) + ' ' + (y + 4) + 'h1v1h-1z';
      }
      const dots = document.createElementNS(url, 'path');
      dots.setAttribute('d', modules); svg.append(dots);
      get('qr-code').replaceChildren(svg);
      get('qr-dialog').showModal();
    } catch { report(feedback, '无法生成二维码。', 'error'); }
  };
  get('qr-close').addEventListener('click', () => get('qr-dialog').close());
  get('qr-dialog').addEventListener('close', () => get('qr-code').replaceChildren());

  let rules = [];
  function renderRules() {
    const list = get('patch-lines');
    list.replaceChildren(...rules.map((rule, index) => {
      const row = element('div', '', 'patch-line');
      const field = element('input');
      field.value = rule; field.required = true; field.placeholder = 'DOMAIN,example.net,DIRECT'; field.maxLength = 1024;
      field.setAttribute('aria-label', '规则 ' + (index + 1));
      field.addEventListener('input', () => { rules[index] = field.value; });
      const move = delta => {
        const next = index + delta;
        [rules[index], rules[next]] = [rules[next], rules[index]]; renderRules();
        list.children[next].querySelector('input')?.focus();
      };
      row.append(field, button('↑', 'ghost', () => move(-1), { label: '上移规则', disabled: index === 0 }),
        button('↓', 'ghost', () => move(1), { label: '下移规则', disabled: index + 1 === rules.length }),
        button('×', 'danger', () => { rules.splice(index, 1); renderRules(); }, { label: '移除规则' }));
      return row;
    }));
  }
  get('patch-add').addEventListener('click', () => {
    if (rules.length === 200) return;
    rules.push(''); renderRules();
    get('patch-lines').lastElementChild.querySelector('input')?.focus();
  });
  get('patch-form').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      ({ rules } = await api('/desk/custom-rules', 'PUT', { rules }));
      renderRules(); report('patch-status', '分流补丁已保存。', 'success');
    } catch (error) { report('patch-status', error.message, 'error'); }
  });
  function fillIni(config) { get('ini-enabled').checked = config.enabled; get('ini-text').value = config.ini; }
  get('ini-form').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      fillIni(await api('/desk/custom-ini', 'PUT', { enabled: get('ini-enabled').checked, ini: get('ini-text').value }));
      report('ini-status', '模板已保存。', 'success');
    } catch (error) { report('ini-status', error.message, 'error'); }
  });
  get('ini-sync').addEventListener('click', async () => {
    try { fillIni(await api('/desk/custom-ini/sync', 'POST')); report('ini-status', '已同步 Github 模板。', 'success'); }
    catch (error) { report('ini-status', error.message, 'error'); }
  });
  get('ini-reset').addEventListener('click', async () => {
    if (!confirm('恢复默认模板？')) return;
    try { fillIni(await api('/desk/custom-ini', 'DELETE')); report('ini-status', '已恢复默认模板。', 'success'); }
    catch (error) { report('ini-status', error.message, 'error'); }
  });

  let convertKey = '';
  function fillAuth(config) {
    get('convert-enabled').checked = config.enabled;
    get('convert-header-enabled').checked = config.headerAuthEnabled;
    get('convert-age-enabled').checked = config.ageEnabled;
    get('convert-header-name').value = config.authHeaderName;
    get('convert-age-key').value = config.agePublicKey;
    get('convert-key').value = '';
    convertKey = config.profileKey || '';
    get('convert-copy-key').disabled = !convertKey;
  }
  get('convert-auth-form').addEventListener('submit', async event => {
    event.preventDefault();
    try {
      fillAuth(await api('/desk/convert-auth', 'PUT', {
        enabled: get('convert-enabled').checked, headerAuthEnabled: get('convert-header-enabled').checked,
        ageEnabled: get('convert-age-enabled').checked, authHeaderName: get('convert-header-name').value || 'X-Key',
        agePublicKey: get('convert-age-key').value.trim(), profileKey: get('convert-key').value
      }));
      report('convert-auth-status', '在线转换设置已保存。', 'success');
    } catch (error) { report('convert-auth-status', error.message, 'error'); }
  });
  get('convert-age-generate').addEventListener('click', () => desk.generateAgeKey('convert-age-key', 'convert-auth-status'));
  get('convert-copy-key').addEventListener('click', () => {
    if (convertKey) return copy(get('convert-header-name').value + ': ' + convertKey, 'convert-auth-status');
  });

  function renderAudit(logs) {
    get('audit-entries').replaceChildren(...(logs.length ? logs.map(log =>
      element('li', new Date(log.time).toLocaleString('zh-CN') + ' · ' + log.target + ' · ' + log.client))
      : [element('li', '暂无记录', 'hint')]));
  }
  async function loadAudit() {
    try { renderAudit((await api('/desk/audit-logs')).logs); }
    catch (error) { report('audit-status', error.message, 'error'); }
  }
  get('audit-refresh').addEventListener('click', loadAudit);
  get('audit-clear').addEventListener('click', async () => {
    if (!confirm('清空全部访问记录？')) return;
    try { renderAudit((await api('/desk/audit-logs', 'DELETE')).logs); report('audit-status', '访问记录已清空。', 'success'); }
    catch (error) { report('audit-status', error.message, 'error'); }
  });
  get('restore-form').addEventListener('submit', async event => {
    event.preventDefault();
    const file = get('restore-file').files[0], mode = get('restore-mode').value;
    if (!file) return;
    if (mode === 'replace' && !confirm('覆盖会移除备份中没有的现有条目。继续？')) return;
    try {
      if (file.size > 8 * 1024 * 1024) throw new Error('备份超过 8 MiB。');
      const backup = JSON.parse(await file.text());
      const result = await api('/desk/restore', 'POST', { ...backup, mode });
      report('restore-status', '已恢复 ' + result.restored + ' 个条目。', 'success');
      await desk.refreshSnapshots();
      globalThis.dispatchEvent(new Event('desk-restore-complete'));
    } catch (error) { report('restore-status', error.message, 'error'); }
  });

  let loaded = new Set();
  function loadTab(name) {
    if (loaded.has(name)) return;
    loaded.add(name);
    if (name === 'rules') {
      api('/desk/custom-rules').then(data => { rules = data.rules; renderRules(); }).catch(error => report('patch-status', error.message, 'error'));
      api('/desk/custom-ini').then(fillIni).catch(error => report('ini-status', error.message, 'error'));
    }
    if (name === 'monitor') {
      api('/desk/convert-auth').then(fillAuth).catch(error => report('convert-auth-status', error.message, 'error'));
      loadAudit();
    }
  }
  globalThis.addEventListener('desk-tab-changed', () => loadTab(location.hash.slice(1)));
  loadTab(location.hash.slice(1));
})();
`;
