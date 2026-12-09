export const deskProfilePanel = String.raw`
<div class="section-heading"><div><h1>订阅档案</h1><p>编排档案内的订阅顺序，并为 OpenClash 生成独立访问链接。</p></div></div>
<div id="profile-panel" class="profile-layout">
  <aside class="card profile-sidebar" aria-label="档案列表">
    <button id="profile-new" class="btn-secondary" type="button">＋ 新建档案</button>
    <select id="profile-select" aria-label="选择档案" hidden></select>
    <div id="profile-nav" class="profile-nav"></div>
  </aside>
  <div class="stack">
    <p id="profile-message" class="status-line" role="status" aria-live="polite"></p>
    <div id="profile-empty" class="card placeholder"><h2>选择一个订阅档案</h2><p>也可以新建档案，按槽位加入需要的订阅。</p></div>
    <form id="profile-editor" class="stack" hidden>
      <section class="card" aria-labelledby="profile-detail-title">
        <div class="profile-intro">
          <h2 id="profile-detail-title">档案设置</h2>
          <div class="actions">
            <button id="profile-copy" class="btn-secondary" type="button">复制订阅链接</button>
            <button id="header-copy" class="btn-secondary" type="button">复制请求头</button>
            <button id="profile-ua-copy" class="btn-secondary" type="button">复制 Nikki 暗号</button>
          </div>
        </div>
        <div class="desk-fields">
          <label>档案名称<input id="profile-name" required maxlength="80"></label>
          <label>档案 ID<input id="profile-id" required pattern="[a-zA-Z0-9_\-]{1,32}" autocomplete="off"></label>
        </div>
        <label class="switch profile-enabled"><input id="profile-enabled" type="checkbox" role="switch">启用档案</label>
      </section>
      <section class="card" aria-labelledby="slots-title">
        <div class="card-head"><div><h2 id="slots-title">订阅槽位</h2><p>第 1–3 位用于 AI，第 4 位用于灾备，第 5 位起用于常规订阅。</p></div></div>
        <div id="profile-slots" class="slot-list"></div>
        <button id="slot-add" class="btn-secondary add-slot" type="button">＋ 添加槽位</button>
      </section>
      <details class="card advanced" id="profile-advanced">
        <summary>高级转换与安全参数</summary>
        <div class="advanced-content">
          <div class="actions">
            <button id="profile-openclash" class="btn-secondary" type="button">OpenClash 预设</button>
            <button id="profile-nikki" class="btn-secondary" type="button">Nikki 预设</button>
            <button id="profile-mixin" class="btn-secondary" type="button">复制 Nikki Mixin</button>
          </div>
          <div class="actions">
            <label class="switch"><input id="profile-header" type="checkbox" role="switch">请求头门禁</label>
            <label class="switch"><input id="profile-ua-enabled" type="checkbox" role="switch">User-Agent 暗号</label>
            <label class="switch"><input id="profile-query" type="checkbox" role="switch">URL 参数门禁</label>
            <label class="switch"><input id="profile-sanitize" type="checkbox" role="switch">清洗节点名称</label>
          </div>
          <div class="desk-fields">
            <label>转换目标<select id="profile-target"><option value="clash">Clash / Mihomo (OpenClash)</option><option value="clashr">ClashR</option></select></label>
            <label>请求头名称<input id="profile-header-name" placeholder="X-Key" autocomplete="off"></label>
            <label>自定义档案密钥<input id="profile-key" type="password" minlength="8" maxlength="128" autocomplete="new-password" placeholder="留空则生成或沿用密钥"></label>
            <label>User-Agent 暗号<input id="profile-ua-secret" type="password" autocomplete="new-password" placeholder="留空自动生成"></label>
            <label>Age 加密模式<select id="profile-age-mode"><option value="off">关闭</option><option value="top">顶层配置</option>
              <option value="providers">子节点池</option><option value="both">顶层与子节点池</option></select></label>
            <label class="field-wide">Age 公钥<input id="profile-age-key" placeholder="age1…" autocomplete="off" spellcheck="false"></label>
            <div class="actions field-wide"><button id="profile-age-generate" class="btn-secondary" type="button">生成 Age 密钥对</button>
              <button id="profile-ua-generate" class="btn-secondary" type="button">生成 Nikki 暗号</button></div>
            <label>包含规则<input id="profile-include" maxlength="2048"></label>
            <label>排除规则<input id="profile-exclude" maxlength="2048"></label>
          </div>
          <div class="convert-options" id="profile-options"></div>
        </div>
      </details>
      <div class="card save-bar">
        <button id="profile-save" class="btn-primary" type="submit">保存档案</button>
        <div class="actions"><button id="profile-reset" class="btn-danger" type="button">重置密钥</button>
        <button id="profile-delete" class="btn-danger" type="button">删除档案</button></div>
      </div>
    </form>
  </div>
</div>
`;

export const deskRulePanel = String.raw`
<div class="lab-grid">
  <section class="card" aria-labelledby="rule-input-title">
    <div class="card-head"><h2 id="rule-input-title">节点输入</h2></div>
    <div class="stack">
      <label class="field">每行一个节点名，可包含 [订阅 1] 等槽位前缀
        <textarea id="rule-names" class="rule-input" rows="10" spellcheck="false"></textarea>
      </label>
      <div class="actions"><button id="rule-examples" class="btn-secondary" type="button">填入示例节点</button>
      <button id="rule-clear" class="btn-ghost" type="button">清空</button></div>
    </div>
  </section>
  <section class="card" aria-labelledby="rule-output-title">
    <div class="card-head"><h2 id="rule-output-title">分组结果</h2></div>
    <div class="stack">
      <p id="rule-status" class="status-line" role="status" aria-live="polite">输入节点名后自动匹配规则。</p>
      <div id="rule-result" class="rule-list"></div>
    </div>
  </section>
</div>
`;

export const deskAlertsPanel = String.raw`
<section class="card" aria-labelledby="alerts-title">
  <div class="card-head"><div><h2 id="alerts-title">定时告警与邮件通知</h2><p>设置巡检阈值和告警接收方式。</p></div></div>
  <form id="alert-settings" class="stack">
    <label class="switch"><input id="alert-enabled" type="checkbox" role="switch">启用定时告警</label>
    <div class="desk-fields">
      <label>发件地址<input id="alert-sender" type="email" required></label>
      <label>收件地址<input id="alert-recipient" type="email" required></label>
      <label>剩余流量阈值（%）<input id="alert-quota" type="number" min="0" max="100" step="any" required></label>
      <label>到期阈值（天）<input id="alert-expiry" type="number" min="0" max="365" step="any" required></label>
      <label class="field-wide">Webhook（可选）<input id="alert-webhook" type="url" autocomplete="off"></label>
    </div>
    <div class="actions">
      <button id="alert-save" class="btn-primary" type="submit">保存告警设置</button>
      <button id="alert-test" class="btn-secondary" type="button">发送测试邮件</button>
    </div>
  </form>
  <p id="alert-message" class="status-line" role="status" aria-live="polite"></p>
</section>
`;

export const deskProfileScript = String.raw`
(() => {
  const { get, element, button, api, report } = desk;
  const profilesPath = '/desk/profiles';
  const pathFor = id => profilesPath + '/' + encodeURIComponent(id);
  const choices = [['emoji', 'Emoji'], ['udp', 'UDP'], ['sort', '排序'], ['scv', '跳过证书校验']];
  const states = { HEALTHY: '正常', WARNING: '预警', INVALID: '失效', PENDING: '未检测' };
  const severity = { HEALTHY: 0, WARNING: 1, INVALID: 2 };
  let profiles = [], active, dashboard = { profiles: [], alerts: [] };
  let dashboardVersion = 0, scanInProgress = false;

  function badge(label, className = '') {
    return element('span', label, 'pill' + (className ? ' ' + className : ''));
  }
  function healthBadge(state = 'PENDING') {
    const pill = badge(states[state]);
    pill.dataset.health = state;
    return pill;
  }
  function toggle(label, checked, callback) {
    const node = element('label', '', 'switch'), input = element('input');
    input.type = 'checkbox'; input.checked = checked;
    input.setAttribute('role', 'switch');
    input.addEventListener('change', () => callback(input.checked));
    node.append(input, element('span', label));
    return node;
  }
  function field(container, title, type, value, change) {
    const label = element('label', title), input = element('input');
    input.type = type; input.value = value; input.autocomplete = 'off';
    input.addEventListener('input', () => change(type === 'number' ? input.valueAsNumber : input.value));
    label.append(input); container.append(label);
    return input;
  }
  function option(value, title) {
    const item = element('option', title); item.value = value; return item;
  }
  function trackedStatuses() {
    return dashboard.profiles.flatMap(profile => profile.slots.filter(slot => slot.enabled).map(slot => ({ profile, slot })));
  }
  function progressPercent(status) {
    return status?.totalBytes > 0 && status.remainingBytes != null
      ? Math.max(0, Math.min(100, Math.round(status.remainingBytes * 100 / status.totalBytes))) : null;
  }
  function progressBar(remaining) {
    const bar = element('progress'); bar.max = 100; bar.value = remaining;
    bar.setAttribute('aria-label', '剩余流量 ' + remaining + '%');
    return bar;
  }
  function statusBlock(status, compact = false) {
    const box = element('div', '', compact ? 'health-mini' : 'desk-status');
    const state = status?.state ?? 'PENDING';
    box.dataset.health = state;
    const line = element('div', '', 'health-mini');
    line.append(healthBadge(state));
    const remaining = progressPercent(status);
    if (remaining !== null) line.append(progressBar(remaining), element('small', remaining + '%'));
    box.append(line);
    if (compact || !status) return box;
    const remainingTime = status.expire == null ? null : status.expire * 1000 - Date.now();
    const countdown = remainingTime === null ? '未知' : remainingTime <= 0 ? '已到期'
      : remainingTime < 86400000 ? Math.ceil(remainingTime / 3600000) + ' 小时' : Math.ceil(remainingTime / 86400000) + ' 天';
    const timestamp = status.checkedAt ? new Date(status.checkedAt).toLocaleString('zh-CN') : '未检测';
    const latency = status.latencyMs == null ? '' : ' · ' + status.latencyMs + ' ms';
    box.append(element('small', '距到期 ' + countdown + ' · ' + timestamp + latency));
    if (status.reasons?.length) box.append(element('small', status.reasons.join('、')));
    return box;
  }
  function syncSnapshotStatuses() {
    const statuses = new Map();
    for (const { slot } of trackedStatuses()) {
      if (!slot.storedName || !slot.status) continue;
      const prior = statuses.get(slot.storedName);
      if (!prior || severity[slot.status.state] > severity[prior.state]) statuses.set(slot.storedName, slot.status);
    }
    for (const card of document.querySelectorAll('[data-stored-subscription]')) {
      card.querySelector('.desk-status')?.remove();
      const state = statuses.get(card.dataset.storedSubscription);
      if (state) card.append(statusBlock(state));
    }
  }
  function renderDashboard() {
    const overview = get('status-overview'), banner = get('desk-alert-banner');
    const entries = trackedStatuses(), rows = new Map();
    const counts = { HEALTHY: 0, WARNING: 0, INVALID: 0, PENDING: 0 };
    const list = element('div', '', 'status-list');
    for (const { profile, slot } of entries) {
      const state = slot.status?.state ?? 'PENDING';
      counts[state]++;
      const row = element('article', '', 'status-row');
      row.tabIndex = -1;
      row.dataset.health = state;
      row.dataset.profileId = profile.id;
      row.dataset.slotId = slot.id;
      const title = element('div', '', 'status-title');
      title.append(element('h3', slot.name), element('small', profile.name + ' · 槽位 ' + slot.slot));
      row.append(title, statusBlock(slot.status));
      const identifier = JSON.stringify([profile.id, slot.name]);
      if (!rows.has(identifier)) rows.set(identifier, row);
      list.append(row);
    }
    const stats = element('div', '', 'health-stats');
    for (const [state, count] of Object.entries(counts)) {
      const card = element('div', '', 'health-stat');
      card.dataset.health = state;
      card.append(element('small', states[state]), element('strong', String(count)));
      stats.append(card);
      if (state !== 'PENDING') get('health-' + state.toLowerCase()).textContent = String(count);
    }
    if (!entries.length) list.append(element('p', '启用档案槽位后，这里会显示巡检状态。', 'hint'));
    overview.replaceChildren(stats, list);

    banner.hidden = dashboard.alerts.length === 0;
    banner.replaceChildren();
    if (!banner.hidden) {
      banner.dataset.health = dashboard.alerts.some(alert => alert.state === 'INVALID') ? 'INVALID' : 'WARNING';
      const content = element('div');
      content.append(element('strong', dashboard.alerts.length + ' 个槽位需要关注'));
      const items = element('ul', '', 'alert-items');
      for (const alert of dashboard.alerts) {
        const item = element('li');
        const link = button(alert.profile + ' / ' + alert.slot + ' · ' + states[alert.state] + ' · ' + alert.reasons.join('、'), 'ghost', () => {
          desk.selectTab('monitor', { historyEntry: true });
          const row = rows.get(JSON.stringify([alert.profileId, alert.slot]));
          row?.focus({ preventScroll: true });
          row?.scrollIntoView({ block: 'nearest' });
        });
        item.append(link); items.append(item);
      }
      content.append(items);
      banner.append(content);
    } else {
      delete banner.dataset.health;
    }
    syncSnapshotStatuses();
  }
  async function loadDashboard(refresh = false) {
    if (scanInProgress) return;
    if (refresh) scanInProgress = true;
    const version = ++dashboardVersion;
    try {
      const latest = await api(refresh ? '/desk/sub-status/refresh' : '/desk/sub-status', refresh ? 'POST' : 'GET');
      if (version !== dashboardVersion) return;
      dashboard = latest;
      renderDashboard();
      renderSlotStatuses();
    } finally {
      if (refresh) scanInProgress = false;
    }
  }

  function role(index) {
    if (index < 3) return ['ai', 'AI 池'];
    if (index === 3) return ['backup', '灾备'];
    return ['daily', '常规池'];
  }
  function renderSlotStatuses() {
    const saved = new Map(dashboard.profiles.find(profile => profile.id === active?.id)?.slots.map(slot => [slot.id, slot.status]) ?? []);
    for (const node of get('profile-slots').querySelectorAll('[data-slot-health]')) {
      const slot = active?.slots.find(item => item.id === node.dataset.slotHealth);
      node.replaceChildren(slot?.enabled ? statusBlock(saved.get(slot.id), true) : badge('已停用'));
    }
  }
  function renderSlots() {
    const container = get('profile-slots');
    container.replaceChildren();
    if (!active) return;
    get('slot-add').disabled = active.slots.length >= 32;
    if (!active.slots.length) container.append(element('p', '暂无槽位。添加后可设置上游链接或关联固化订阅。', 'slot-empty'));
    active.slots.forEach((slot, index) => {
      const card = element('article', '', 'slot-row');
      card.dataset.slotId = slot.id;
      const top = element('div', '', 'slot-top'), labels = element('div', '', 'slot-labels');
      const [roleName, roleTitle] = role(index);
      const pill = badge(roleTitle); pill.dataset.role = roleName;
      labels.append(element('span', '#' + (index + 1), 'slot-number'), pill);
      const status = element('div', '', 'health-mini');
      status.dataset.slotHealth = slot.id;
      const tools = element('div', '', 'actions slot-tools');
      function rowControl(key, symbol, title, action, disabled = false) {
        const control = button(symbol, key === 'remove' ? 'danger' : 'ghost', action, { label: title, disabled });
        control.dataset.slotAction = key;
        return control;
      }
      function move(delta, command) {
        const next = index + delta;
        [active.slots[index], active.slots[next]] = [active.slots[next], active.slots[index]];
        renderSlots();
        const current = container.children[next];
        const control = current.querySelector('[data-slot-action="' + command + '"]:not(:disabled)');
        (control ?? current.querySelector('input'))?.focus();
      }
      tools.append(
        toggle('启用', slot.enabled, checked => { slot.enabled = checked; renderSlotStatuses(); }),
        rowControl('up', '↑', '上移槽位 ' + (index + 1), () => move(-1, 'up'), index === 0),
        rowControl('down', '↓', '下移槽位 ' + (index + 1), () => move(1, 'down'), index === active.slots.length - 1),
        rowControl('remove', '×', '移除槽位 ' + (index + 1), () => {
          active.slots.splice(index, 1); renderSlots(); get('slot-add').focus();
        })
      );
      top.append(labels, status, tools);
      const fields = element('div', '', 'slot-fields');
      const name = field(fields, '订阅名称', 'text', slot.name, value => { slot.name = value; });
      name.required = true; name.maxLength = 80;
      const mode = element('label', '刷新方式'), select = element('select');
      select.append(option('auto', '定期刷新 (auto)'), option('once', '单次固化 (once)'));
      select.value = slot.mode;
      select.addEventListener('change', () => {
        slot.mode = select.value;
        renderSlots();
        container.children[index].querySelector('select')?.focus();
      });
      mode.append(select); fields.append(mode);
      card.append(top, fields);
      if (slot.mode === 'auto') {
        field(fields, '上游链接', 'url', slot.url || '', value => { slot.url = value; }).required = true;
        const interval = field(fields, '更新间隔（秒）', 'number', slot.interval ?? 14400, value => { slot.interval = value; });
        interval.required = true; interval.min = 1; interval.step = 1;
      } else {
        const nameField = field(fields, '已固化订阅名', 'text', slot.storedName || '', value => { slot.storedName = value; });
        nameField.required = true;
        const sourceField = field(fields, '单次抓取链接（可选）', 'url', slot.captureUrl ?? slot.url ?? '', value => { slot.captureUrl = value; });
        const bottom = element('div', '', 'slot-bottom');
        const capture = button('单次抓取 / 关联', 'secondary', async () => {
          if (!nameField.reportValidity() || !sourceField.reportValidity()) return;
          capture.disabled = true;
          try {
            await api(profilesPath + '/capture', 'POST', { storedName: slot.storedName, url: sourceField.value.trim() || undefined });
            slot.captureUrl = ''; slot.url = ''; sourceField.value = '';
            report('profile-message', '已保存固化订阅。保存档案后，槽位设置将生效。', 'success');
            await desk.refreshSnapshots();
          } catch (error) { report('profile-message', error.message, 'error'); }
          finally { capture.disabled = false; }
        });
        bottom.append(capture); card.append(bottom);
      }
      container.append(card);
    });
    renderSlotStatuses();
  }
  function renderProfileNavigation() {
    const nav = get('profile-nav');
    if (!profiles.length) {
      nav.replaceChildren(element('small', '暂无档案'));
      return;
    }
    nav.replaceChildren(...profiles.map(profile => {
      const card = element('button', '', 'profile-card');
      card.type = 'button';
      card.dataset.profileId = profile.id;
      card.setAttribute('aria-pressed', String(profile.id === active?.id));
      const name = element('strong'), dot = element('span', '', 'flag-dot');
      dot.dataset.enabled = String(profile.enabled);
      dot.setAttribute('aria-hidden', 'true');
      name.append(dot, element('span', profile.name));
      card.append(name, element('small', profile.id + ' · ' + (profile.enabled ? '已启用' : '已停用')), badge(profile.slots.length + ' 槽位'));
      card.addEventListener('click', () => {
        if (active?.id === profile.id) return;
        get('profile-select').value = profile.id;
        selectProfile();
        nav.querySelector('[aria-pressed="true"]')?.focus();
      });
      return card;
    }));
  }
  function edit(profile) {
    active = profile ? structuredClone(profile) : undefined;
    get('profile-editor').hidden = !active;
    get('profile-empty').hidden = !!active;
    renderProfileNavigation();
    if (!active) return;
    get('profile-detail-title').textContent = active.saved ? '档案设置' : '新建档案';
    get('profile-id').value = active.id;
    get('profile-id').readOnly = !!active.saved;
    get('profile-name').value = active.name;
    get('profile-enabled').checked = active.enabled;
    get('profile-header').checked = active.headerAuthEnabled !== false;
    get('profile-header-name').value = active.authHeaderName || 'X-Key';
    get('profile-query').checked = active.allowQueryAuth ?? active.headerAuthOnly === false;
    get('profile-ua-enabled').checked = !!active.uaAuthEnabled;
    get('profile-ua-secret').value = active.uaSecret ?? '';
    get('profile-ua-copy').disabled = !active.uaSecret;
    get('profile-sanitize').checked = active.sanitizeNodes !== false;
    get('profile-age-mode').value = active.ageMode ?? 'off';
    get('profile-age-key').value = active.agePublicKey ?? '';
    get('profile-key').value = '';
    get('profile-target').value = active.options.target || 'clash';
    for (const filter of ['include', 'exclude']) get('profile-' + filter).value = active.options[filter] || '';
    get('profile-options').replaceChildren(...choices.map(([key, title]) => {
      const label = element('label', title, 'field'), select = element('select');
      select.id = 'profile-opt-' + key;
      select.append(option('', '默认'), option('true', '开启'), option('false', '关闭'));
      select.value = active.options[key] ?? '';
      label.append(select); return label;
    }));
    get('profile-copy').disabled = !active.saved || !active.profileKey;
    get('header-copy').disabled = !active.saved || !active.profileKey;
    get('profile-reset').disabled = !active.saved;
    get('profile-delete').disabled = !active.saved;
    renderSlots();
  }
  async function loadProfiles(preferred) {
    ({ profiles } = await api(profilesPath));
    const select = get('profile-select');
    select.replaceChildren(option('', '选择档案'), ...profiles.map(profile => option(profile.id, profile.name)));
    if (preferred === undefined && active && !active.saved) {
      select.value = '';
      renderProfileNavigation();
      return;
    }
    select.value = profiles.some(profile => profile.id === preferred) ? preferred : profiles[0]?.id ?? '';
    selectProfile();
  }
  function selectProfile() {
    const profile = profiles.find(item => item.id === get('profile-select').value);
    edit(profile && { ...profile, saved: true });
  }
  get('profile-select').addEventListener('change', selectProfile);
  get('profile-new').addEventListener('click', () => {
    get('profile-select').value = '';
    edit({ id: '', name: '', enabled: true, headerAuthOnly: true, options: {}, slots: [] });
    get('profile-name').focus();
  });
  get('slot-add').addEventListener('click', () => {
    if (!active || active.slots.length >= 32) return;
    active.slots.push({ id: crypto.randomUUID().replaceAll('-', ''), name: '', mode: 'auto', enabled: true, interval: 14400 });
    renderSlots();
    get('profile-slots').lastElementChild.querySelector('input[type="text"]')?.focus();
  });
  get('profile-editor').addEventListener('invalid', event => {
    const advanced = get('profile-advanced');
    if (advanced.contains(event.target)) advanced.open = true;
  }, true);
  get('profile-editor').addEventListener('submit', async event => {
    event.preventDefault();
    if (!active) return;
    const submit = get('profile-save'); submit.disabled = true;
    try {
      const options = { target: get('profile-target').value, include: get('profile-include').value, exclude: get('profile-exclude').value };
      for (const [key] of choices) {
        const value = get('profile-opt-' + key).value;
        if (value) options[key] = value;
      }
      const body = {
        id: get('profile-id').value, name: get('profile-name').value, enabled: get('profile-enabled').checked,
        headerAuthOnly: !get('profile-query').checked, allowQueryAuth: get('profile-query').checked,
        headerAuthEnabled: get('profile-header').checked, authHeaderName: get('profile-header-name').value || 'X-Key',
        uaAuthEnabled: get('profile-ua-enabled').checked, uaSecret: get('profile-ua-secret').value.trim(),
        sanitizeNodes: get('profile-sanitize').checked, ageMode: get('profile-age-mode').value,
        agePublicKey: get('profile-age-key').value.trim(), profileKey: get('profile-key').value || undefined, options,
        slots: active.slots.map(({ id, name, enabled, mode, url, interval, storedName }) =>
          ({ id, name, enabled, mode, ...(mode === 'auto' ? { url, interval } : { storedName }) }))
      };
      const saved = await api(active.saved ? pathFor(active.id) : profilesPath, active.saved ? 'PUT' : 'POST', body);
      await loadProfiles(saved.id);
      report('profile-message', '档案已保存。', 'success');
      loadDashboard().catch(error => report('monitor-status', error.message, 'error'));
    } catch (error) { report('profile-message', error.message, 'error'); }
    finally { submit.disabled = false; }
  });
  async function copy(value, label) {
    try {
      await navigator.clipboard.writeText(value);
      report('profile-message', label + '已复制。', 'success');
    } catch { report('profile-message', '复制失败，请检查浏览器的剪贴板权限。', 'error'); }
  }
  get('profile-copy').addEventListener('click', () => {
    if (!active?.profileKey) return;
    const url = new URL('/sub/profile/' + encodeURIComponent(active.id), location.origin);
    if (active.allowQueryAuth ?? active.headerAuthOnly === false) url.searchParams.set('key', active.profileKey);
    return copy(url.href, '订阅链接');
  });
  get('header-copy').addEventListener('click', () => {
    if (active?.profileKey) return copy((active.authHeaderName || 'X-Key') + ': ' + active.profileKey, '鉴权请求头');
  });
  get('profile-ua-copy').addEventListener('click', () => {
    if (active?.uaSecret) return copy(active.uaSecret, 'Nikki User-Agent 暗号');
  });
  get('profile-ua-generate').addEventListener('click', () => {
    get('profile-ua-enabled').checked = true;
    get('profile-ua-secret').value = 'clash.meta/nikki-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
  });
  get('profile-openclash').addEventListener('click', () => {
    get('profile-header').checked = true;
    get('profile-header-name').value = 'X-Key';
    get('profile-ua-enabled').checked = false;
    get('profile-query').checked = false;
    get('profile-age-mode').value = 'top';
  });
  get('profile-nikki').addEventListener('click', () => {
    get('profile-header').checked = false;
    get('profile-query').checked = false;
    get('profile-ua-enabled').checked = true;
    if (!get('profile-ua-secret').value) get('profile-ua-generate').click();
    get('profile-age-mode').value = 'providers';
  });
  get('profile-age-generate').addEventListener('click', () => desk.generateAgeKey('profile-age-key', 'profile-message'));
  get('profile-mixin').addEventListener('click', () => {
    const slots = active?.slots.filter(slot => slot.enabled) ?? [];
    if (!slots.length) { report('profile-message', '请先启用槽位。', 'error'); return; }
    const code = number => {
      let result = '';
      for (; number > 0; number = Math.floor((number - 1) / 26)) result = String.fromCharCode(97 + (number - 1) % 26) + result;
      return result;
    };
    const lines = ['# Nikki Mixin：将私钥填入以下占位符。',
      '# 顶层也加密时，在客户端本地设置 CLASH_AGE_SECRET_KEY。', 'proxy-providers:'];
    slots.forEach((_, index) => lines.push('  pool-' + code(index + 1) + ':', '    age-secret-key: "<填入本地私钥>"'));
    return copy(lines.join('\n') + '\n', 'Nikki Mixin');
  });
  get('profile-reset').addEventListener('click', async () => {
    if (!active?.saved || !confirm('重置后，使用旧密钥的客户端需要更新。继续？')) return;
    const control = get('profile-reset'), id = active.id;
    control.disabled = true;
    try {
      const { profileKey } = await api(pathFor(id) + '/reset-key', 'POST');
      const stored = profiles.find(item => item.id === id);
      if (stored) stored.profileKey = profileKey;
      if (active?.id === id) {
        active.profileKey = profileKey;
        get('profile-copy').disabled = get('header-copy').disabled = false;
      }
      report('profile-message', '密钥已重置。', 'success');
    } catch (error) { report('profile-message', error.message, 'error'); }
    finally { control.disabled = !active?.saved; }
  });
  get('profile-delete').addEventListener('click', async () => {
    if (!active?.saved || !confirm('删除档案「' + active.name + '」？')) return;
    const control = get('profile-delete');
    control.disabled = true;
    try {
      await api(pathFor(active.id), 'DELETE');
      await loadProfiles();
      report('profile-message', '档案已删除。', 'success');
      loadDashboard().catch(error => report('monitor-status', error.message, 'error'));
    } catch (error) { report('profile-message', error.message, 'error'); }
    finally { control.disabled = !active?.saved; }
  });
  get('status-refresh').addEventListener('click', async () => {
    const control = get('status-refresh'); control.disabled = true; control.textContent = '正在检测…';
    report('desk-status', '正在检测已启用的订阅槽位…');
    try {
      await loadDashboard(true);
      report('desk-status', '订阅检测完成。', 'success');
    } catch (error) { report('desk-status', error.message, 'error'); }
    finally { control.disabled = false; control.textContent = '立即检测'; }
  });

  function fillAlerts(config) {
    get('alert-enabled').checked = config.enabled;
    get('alert-sender').value = config.senderEmail;
    get('alert-recipient').value = config.recipientEmail;
    get('alert-webhook').value = config.webhookUrl;
    get('alert-quota').value = config.remainingPercent;
    get('alert-expiry').value = config.expiryDays;
  }
  get('alert-settings').addEventListener('submit', async event => {
    event.preventDefault();
    const submit = get('alert-save'); submit.disabled = true;
    try {
      fillAlerts(await api('/desk/alerts', 'PUT', {
        enabled: get('alert-enabled').checked, senderEmail: get('alert-sender').value, recipientEmail: get('alert-recipient').value,
        webhookUrl: get('alert-webhook').value, remainingPercent: get('alert-quota').valueAsNumber, expiryDays: get('alert-expiry').valueAsNumber
      }));
      report('alert-message', '告警设置已保存。', 'success');
    } catch (error) { report('alert-message', error.message, 'error'); }
    finally { submit.disabled = false; }
  });
  get('alert-test').addEventListener('click', async () => {
    const control = get('alert-test'); control.disabled = true;
    try {
      await api('/desk/alerts/test', 'POST');
      report('alert-message', '已按保存的设置发送测试邮件。', 'success');
    } catch (error) { report('alert-message', error.message, 'error'); }
    finally { control.disabled = false; }
  });

  const ruleInput = get('rule-names'), ruleResult = get('rule-result');
  function renderRules(results) {
    ruleResult.replaceChildren(...results.map(result => {
      const card = element('article', '', 'rule-card');
      const hits = element('div', '', 'rule-groups');
      for (const group of result.matched) {
        const pill = badge(group); pill.dataset.match = 'true'; hits.append(pill);
      }
      if (!result.matched.length) hits.append(element('small', '无命中分组'));
      const excluded = element('details');
      excluded.append(element('summary', result.excluded.length + ' 个排除分组'));
      const pills = element('div', '', 'rule-groups');
      pills.append(...result.excluded.map(group => badge(group)));
      excluded.append(pills);
      card.append(element('strong', result.name), hits, excluded);
      return card;
    }));
    report('rule-status', results.length ? '已匹配 ' + results.length + ' 个节点。' : '没有可匹配的节点。');
  }
  let timer, revision = 0;
  function scheduleRules() {
    clearTimeout(timer);
    const current = ++revision;
    const nodes = ruleInput.value.split(/\r?\n/).map(name => name.trim()).filter(Boolean);
    ruleResult.replaceChildren();
    if (!nodes.length) { report('rule-status', '输入节点名后自动匹配规则。'); return; }
    report('rule-status', '正在匹配分组…');
    timer = setTimeout(async () => {
      try {
        const data = await api('/desk/test-rules', 'POST', { nodes });
        if (current === revision) renderRules(data.results);
      } catch (error) {
        if (current === revision) report('rule-status', error.message, 'error');
      }
    }, 300);
  }
  ruleInput.addEventListener('input', scheduleRules);
  get('rule-examples').addEventListener('click', () => {
    ruleInput.value = '[订阅 1] 🇯🇵 日本 下载专用 | x0.01\n[订阅 1] 🇭🇰 香港 | x0.8\n[订阅 5] 🇭🇰 香港 IPLC 01';
    scheduleRules(); ruleInput.focus();
  });
  get('rule-clear').addEventListener('click', () => {
    ruleInput.value = ''; scheduleRules(); ruleInput.focus();
  });

  globalThis.addEventListener('desk-snapshots-loaded', syncSnapshotStatuses);
  globalThis.addEventListener('desk-restore-complete', () => {
    loadProfiles().catch(error => report('profile-message', error.message, 'error'));
    loadDashboard().catch(error => report('monitor-status', error.message, 'error'));
  });
  loadProfiles().catch(error => report('profile-message', error.message, 'error'));
  loadDashboard().catch(error => report('monitor-status', error.message, 'error'));
  api('/desk/alerts').then(fillAlerts).catch(error => report('alert-message', error.message, 'error'));
})();
`;
