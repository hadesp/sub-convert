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
            <button id="profile-back" class="btn-ghost" type="button">返回档案列表</button>
            <button id="profile-copy" class="btn-secondary" type="button">复制订阅链接</button>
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
        <summary>客户端模式与门禁</summary>
        <div class="advanced-content">
          <fieldset class="client-modes" aria-label="客户端模式">
            <label><input type="radio" name="client-mode" value="openclash"><span><strong>OpenClash</strong><small>请求头门禁 · 推荐</small></span></label>
            <label><input type="radio" name="client-mode" value="nikki"><span><strong>Nikki</strong><small>User-Agent 暗号</small></span></label>
            <label><input type="radio" name="client-mode" value="url"><span><strong>通用 URL</strong><small>参数门禁</small></span></label>
            <label><input type="radio" name="client-mode" value="custom"><span><strong>高级自定义</strong><small>组合门禁</small></span></label>
          </fieldset>
          <div id="profile-gate-switches" class="actions" hidden>
            <label class="switch"><input id="profile-header" type="checkbox" role="switch">请求头门禁</label>
            <label class="switch"><input id="profile-ua-enabled" type="checkbox" role="switch">User-Agent 暗号</label>
            <label class="switch"><input id="profile-query" type="checkbox" role="switch">URL 参数门禁</label>
          </div>
          <div class="desk-fields">
            <label id="profile-header-row">请求头名称<input id="profile-header-name" placeholder="X-Key" autocomplete="off"></label>
            <label id="profile-key-row">档案密钥<input id="profile-key" type="password" minlength="8" maxlength="128" autocomplete="new-password" placeholder="留空则生成或沿用密钥"></label>
            <div id="profile-header-actions" class="field-wide">
              <button id="header-copy" class="btn-secondary" type="button">复制完整请求头（X-Key: 密钥）</button>
              <p class="hint">将这行请求头填入 OpenClash 的订阅请求头设置。</p>
            </div>
            <label id="profile-ua-row" class="field-wide">User-Agent 暗号<input id="profile-ua-secret" type="password" autocomplete="new-password" placeholder="留空自动生成"></label>
            <div id="profile-ua-actions" class="actions field-wide">
              <button id="profile-ua-generate" class="btn-secondary" type="button">生成暗号</button>
              <button id="profile-ua-copy" class="btn-secondary" type="button">复制暗号</button>
              <button id="profile-mixin" class="btn-secondary" type="button">复制 Nikki Mixin</button>
            </div>
          </div>
          <details id="profile-age-settings" class="profile-extra">
            <summary>Age 公钥与转换设置</summary>
            <div class="desk-fields">
              <label>Age 加密模式<select id="profile-age-mode"><option value="off">关闭</option><option value="top">顶层配置</option>
                <option value="providers">子节点池</option><option value="both">顶层与子节点池</option></select></label>
              <label>Age 公钥<input id="profile-age-key" placeholder="age1…" autocomplete="off" spellcheck="false"></label>
              <div class="actions field-wide"><button id="profile-age-generate" class="btn-secondary" type="button">生成 Age 密钥对</button>
                <label class="switch"><input id="profile-sanitize" type="checkbox" role="switch">清洗节点名称</label></div>
              <label>转换目标<select id="profile-target"><option value="clash">Clash / Mihomo (OpenClash)</option><option value="clashr">ClashR</option></select></label>
              <label>包含规则<input id="profile-include" maxlength="2048"></label>
              <label>排除规则<input id="profile-exclude" maxlength="2048"></label>
            </div>
            <div class="convert-options" id="profile-options"></div>
          </details>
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
    <label class="switch"><input id="alert-enabled" type="checkbox" role="switch">启用邮件 / Webhook 告警</label>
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
  let profiles = [], active, dashboard = { profiles: [], alerts: [] };
  let dashboardVersion = 0, scanInProgress = false, expandedSlot;

  function badge(label, className = '') {
    return element('span', label, 'pill' + (className ? ' ' + className : ''));
  }
  function healthBadge(state = 'PENDING') {
    const pill = badge(states[state], 'health-dot');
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
  function applySnapshotHealth() {
    const pools = new Map((desk.snapshots || []).filter(item => item.health).map(item => [item.name, item.health]));
    for (const { slot } of trackedStatuses()) {
      const latest = pools.get(slot.storedName);
      if (!latest) continue;
      const time = Date.parse(latest.lastAttemptAt || latest.fetchedAt || '') || 0;
      const previous = Date.parse(slot.status?.lastAttemptAt || slot.status?.fetchedAt || '') || 0;
      if (time < previous) continue;
      slot.status = { ...slot.status, ...latest, id: slot.id, checkedAt: latest.lastAttemptAt || slot.status?.checkedAt };
    }
    dashboard.alerts = trackedStatuses().flatMap(({ profile, slot }) => slot.status && slot.status.state !== 'HEALTHY'
      ? [{ profileId: profile.id, slotId: slot.id, profile: profile.name, slot: slot.name, state: slot.status.state, reasons: slot.status.reasons || [] }] : []);
  }
  function progressPercent(status) {
    if (status?.remainingPercent != null) return Math.round(status.remainingPercent);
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
    if (remaining !== null) line.append(progressBar(remaining));
    if (status) {
      line.append(element('small', (status.nodes ?? '–') + ' 个节点'),
        element('small', '余 ' + desk.formatBytes(status.remainingBytes) + (remaining === null ? '' : ' · ' + remaining + '%')));
    }
    box.append(line);
    if (!status) return box;
    const remainingTime = status.expire == null ? null : status.expire * 1000 - Date.now();
    const countdown = remainingTime === null ? '未知' : remainingTime <= 0 ? '已到期'
      : remainingTime < 86400000 ? Math.ceil(remainingTime / 3600000) + ' 小时' : Math.ceil(remainingTime / 86400000) + ' 天';
    box.append(element('small', '到期 ' + countdown + (status.localOnly ? ' · 仅本地同步' : '')));
    if (compact) return box;
    box.append(element('small', '检测于 ' + formatCheckTime(status.checkedAt)));
    if (status.reasons?.length) box.append(element('small', status.reasons.join('、')));
    return box;
  }
  function formatCheckTime(value) {
    return value ? new Date(value).toLocaleString('zh-CN') : '尚无记录';
  }
  function fillInspection(inspection) {
    if (!inspection) return;
    get('inspection-enabled').checked = inspection.enabled;
    get('inspection-cycle').value = inspection.intervalHours;
    get('inspection-cycle').disabled = !inspection.enabled;
    get('inspection-last').textContent = formatCheckTime(inspection.lastCheckAt);
    get('inspection-last-auto').textContent = formatCheckTime(inspection.auto?.checkedAt);
    get('inspection-next').textContent = inspection.enabled ? formatCheckTime(inspection.nextAutoAt) : '已关闭';
    const health = get('desk-health');
    health.title = '上次检测 ' + formatCheckTime(inspection.lastCheckAt);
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
      row.append(title, statusBlock(slot.status),
        button('单独重测', 'secondary', event => scan(event.currentTarget, profile.id, slot.id)));
      const identifier = JSON.stringify([profile.id, slot.id]);
      if (!rows.has(identifier)) rows.set(identifier, row);
      list.append(row);
    }
    const stats = element('div', '', 'health-stats');
    for (const [state, count] of Object.entries(counts)) {
      const card = element('div', '', 'health-stat');
      card.dataset.health = state;
      card.append(element('small', states[state]), element('strong', String(count)));
      stats.append(card);
      get('health-' + state.toLowerCase()).textContent = String(count);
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
          const row = rows.get(JSON.stringify([alert.profileId, alert.slotId]));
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
    fillInspection(dashboard.inspection);
  }
  async function loadDashboard(refresh = false, profileId, slotId) {
    if (scanInProgress) return;
    if (refresh) scanInProgress = true;
    const version = ++dashboardVersion;
    try {
      const query = profileId ? '?' + new URLSearchParams({ profileId, slotId }) : '';
      const latest = await api(refresh ? '/desk/sub-status/refresh' + query : '/desk/sub-status', refresh ? 'POST' : 'GET');
      if (version !== dashboardVersion) return;
      dashboard = latest;
      applySnapshotHealth();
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
      const pool = desk.snapshots.find(item => item.name === slot?.storedName);
      const status = saved.get(slot?.id);
      const metrics = pool && (!status || status.fetchedAt !== pool.fetchedAt) ? pool.health : status;
      node.replaceChildren(slot?.enabled ? statusBlock(metrics, true) : badge('已停用'));
    }
  }
  function renderSlots() {
    const container = get('profile-slots');
    container.replaceChildren();
    if (!active) return;
    get('slot-add').disabled = active.slots.length >= 32;
    if (!active.slots.length) container.append(element('p', '添加槽位后请选择一个固化节点池。', 'slot-empty'));
    let enabledOrder = 0;
    active.slots.forEach((slot, index) => {
      const card = element('article', '', 'slot-row');
      card.dataset.slotId = slot.id;
      const top = element('div', '', 'slot-top'), labels = element('div', '', 'slot-labels');
      const [roleName, roleTitle] = role(index);
      const pill = badge(roleTitle); pill.dataset.role = roleName;
      labels.append(element('span', '#' + (index + 1), 'slot-number'), pill);
      if (slot.enabled) enabledOrder++;
      const name = element('div', '', 'slot-identity');
      const poolCode = slot.enabled ? 'pool-' + letters(enabledOrder) : '已停用';
      const poolName = element('small', slot.storedName || '待关联节点池');
      name.append(element('strong', poolCode), poolName);
      const status = element('div', '', 'slot-health');
      status.dataset.slotHealth = slot.id;
      const tools = element('div', '', 'actions slot-tools');
      const fields = element('div', '', 'slot-fields');
      fields.id = 'slot-editor-' + slot.id;
      fields.hidden = expandedSlot !== slot.id;
      const adjust = button(fields.hidden ? '编辑' : '收起', 'ghost', () => {
        expandedSlot = expandedSlot === slot.id ? undefined : slot.id;
        for (const panel of container.querySelectorAll('.slot-fields')) {
          panel.hidden = panel.id !== 'slot-editor-' + expandedSlot;
          const trigger = panel.parentElement.querySelector('[data-slot-expand]');
          trigger.setAttribute('aria-expanded', String(!panel.hidden));
          trigger.textContent = panel.hidden ? '编辑' : '收起';
        }
      });
      adjust.dataset.slotExpand = '';
      adjust.setAttribute('aria-controls', fields.id);
      adjust.setAttribute('aria-expanded', String(!fields.hidden));
      adjust.setAttribute('aria-label', '编辑槽位 ' + (index + 1));
      const pool = () => desk.snapshots.find(item => item.name === slot.storedName);
      const fetchPool = button(pool()?.localOnly || pool()?.mode === 'manual' ? '本地同步' : '一键抓取', 'secondary', async () => {
        const item = pool();
        if (!item) return;
        if (item.localOnly || item.mode === 'manual') { desk.openPoolSync(item); return; }
        fetchPool.disabled = true;
        fetchPool.setAttribute('aria-busy', 'true');
        try {
          await api('/desk/sub/' + encodeURIComponent(item.name) + '/refresh', 'POST');
          await desk.refreshSnapshots();
          report('profile-message', item.name + ' 的节点和流量已更新。', 'success');
        } catch (error) {
          await desk.refreshSnapshots();
          report('profile-message', error.message, 'error');
        } finally { fetchPool.disabled = false; fetchPool.removeAttribute('aria-busy'); }
      }, { disabled: !pool() });
      tools.append(fetchPool, toggle('启用', slot.enabled, checked => { slot.enabled = checked; renderSlots(); }), adjust);
      top.append(labels, name, status, tools);
      card.append(top, fields);
      const nameField = field(fields, '槽位显示名称', 'text', slot.name, value => { slot.name = value; });
      nameField.maxLength = 80;
      const bind = element('label', '关联订阅库'), select = element('select');
      const missing = slot.storedName && !pool() ? [option(slot.storedName, slot.storedName)] : [];
      select.append(option('', '选择节点池'), ...missing, ...desk.snapshots.map(item => option(item.name, item.name)));
      select.value = slot.storedName || '';
      select.addEventListener('change', () => {
        slot.mode = 'once'; slot.storedName = select.value;
        poolName.textContent = slot.storedName || '待关联节点池';
        fetchPool.disabled = !pool();
        fetchPool.textContent = pool()?.localOnly || pool()?.mode === 'manual' ? '本地同步' : '一键抓取';
        renderSlotStatuses();
      });
      bind.append(select); fields.append(bind);
      const editTools = element('div', '', 'slot-bottom actions');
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
      editTools.append(
        rowControl('up', '↑', '上移槽位 ' + (index + 1), () => move(-1, 'up'), index === 0),
        rowControl('down', '↓', '下移槽位 ' + (index + 1), () => move(1, 'down'), index === active.slots.length - 1),
        rowControl('remove', '×', '移除槽位 ' + (index + 1), () => {
          active.slots.splice(index, 1); expandedSlot = undefined; renderSlots(); get('slot-add').focus();
        })
      );
      fields.append(editTools);
      container.append(card);
    });
    renderSlotStatuses();
  }
  function letters(number) {
    let result = '';
    for (; number > 0; number = Math.floor((number - 1) / 26)) result = String.fromCharCode(97 + (number - 1) % 26) + result;
    return result;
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
    expandedSlot = undefined;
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
    get('profile-sanitize').checked = active.sanitizeNodes !== false;
    get('profile-age-mode').value = active.ageMode ?? 'off';
    get('profile-age-key').value = active.agePublicKey ?? '';
    get('profile-key').value = '';
    const gates = ['profile-header', 'profile-ua-enabled', 'profile-query'].map(id => get(id).checked).join(',');
    const mode = get('profile-age-mode').value;
    const preset = gates === 'true,false,false' && mode === 'top' ? 'openclash'
      : gates === 'false,true,false' && mode === 'providers' ? 'nikki'
      : gates === 'false,false,true' && mode === 'off' ? 'url' : 'custom';
    document.querySelector('input[name="client-mode"][value="' + preset + '"]').checked = true;
    renderClientMode();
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
    select.value = profiles.some(profile => profile.id === preferred) ? preferred : '';
    selectProfile();
  }
  function selectProfile() {
    const profile = profiles.find(item => item.id === get('profile-select').value);
    edit(profile && { ...profile, saved: true });
  }
  get('profile-select').addEventListener('change', selectProfile);
  get('profile-back').addEventListener('click', () => {
    const previousId = active?.id;
    get('profile-select').value = '';
    selectProfile();
    const previousCard = Array.from(get('profile-nav').children).find(card => card.dataset.profileId === previousId);
    (previousCard ?? get('profile-new')).focus();
  });
  get('profile-new').addEventListener('click', () => {
    get('profile-select').value = '';
    edit({ id: '', name: '', enabled: true, headerAuthOnly: true, options: {}, slots: [] });
    get('profile-name').focus();
  });
  get('slot-add').addEventListener('click', () => {
    if (!active || active.slots.length >= 32) return;
    expandedSlot = crypto.randomUUID().replaceAll('-', '');
    active.slots.push({ id: expandedSlot, name: '', mode: 'once', enabled: true });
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
    const submit = get('profile-save'), back = get('profile-back');
    submit.disabled = back.disabled = true;
    try {
      const incomplete = active.slots.find(slot => slot.mode !== 'once' || !slot.name.trim() || !slot.storedName);
      if (incomplete) {
        expandedSlot = incomplete.id;
        renderSlots();
        get('slot-editor-' + incomplete.id).querySelector(incomplete.name.trim() ? 'select' : 'input').focus();
        throw new Error('请为每个槽位填写名称并关联一个固化节点池。');
      }
      if (get('profile-age-mode').value !== 'off' && !get('profile-age-key').value.trim()) {
        get('profile-advanced').open = get('profile-age-settings').open = true;
        get('profile-age-key').focus();
        throw new Error('请填写现有 Age 公钥或生成密钥对。');
      }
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
        slots: active.slots.map(({ id, name, enabled, storedName }) => ({ id, name, enabled, mode: 'once', storedName }))
      };
      const saved = await api(active.saved ? pathFor(active.id) : profilesPath, active.saved ? 'PUT' : 'POST', body);
      await loadProfiles(saved.id);
      report('profile-message', '档案已保存。', 'success');
      loadDashboard().catch(error => report('monitor-status', error.message, 'error'));
    } catch (error) { report('profile-message', error.message, 'error'); }
    finally { submit.disabled = back.disabled = false; }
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
    if (active?.profileKey && !get('profile-key').value && (active.authHeaderName || 'X-Key') === (get('profile-header-name').value || 'X-Key')) {
      return copy((active.authHeaderName || 'X-Key') + ': ' + active.profileKey, '完整请求头');
    }
    report('profile-message', '请先保存请求头设置，再复制。', 'error');
  });
  get('profile-ua-copy').addEventListener('click', () => {
    const secret = get('profile-ua-secret').value;
    if (secret) return copy(secret, 'Nikki User-Agent 暗号');
  });
  get('profile-ua-generate').addEventListener('click', () => {
    get('profile-ua-enabled').checked = true;
    get('profile-ua-secret').value = 'clash.meta/nikki-' + Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');
    renderClientMode();
  });
  function renderClientMode() {
    const mode = document.querySelector('input[name="client-mode"]:checked')?.value;
    const header = get('profile-header').checked;
    const ua = get('profile-ua-enabled').checked;
    get('profile-gate-switches').hidden = mode !== 'custom';
    get('profile-header-row').hidden = get('profile-header-actions').hidden = !header;
    get('profile-key-row').hidden = !header && !get('profile-query').checked;
    get('profile-ua-row').hidden = get('profile-ua-actions').hidden = !ua;
    get('profile-ua-copy').disabled = !get('profile-ua-secret').value;
    get('profile-age-mode').disabled = mode !== 'custom';
    get('header-copy').textContent = '复制完整请求头（' + (get('profile-header-name').value || 'X-Key') + ': 密钥）';
  }
  for (const option of document.querySelectorAll('input[name="client-mode"]')) option.addEventListener('change', () => {
    const mode = option.value;
    if (mode !== 'custom') {
      get('profile-header').checked = mode === 'openclash';
      get('profile-query').checked = mode === 'url';
      get('profile-ua-enabled').checked = mode === 'nikki';
      get('profile-age-mode').value = mode === 'openclash' ? 'top' : mode === 'nikki' ? 'providers' : 'off';
      if (mode === 'nikki' && !get('profile-ua-secret').value) get('profile-ua-generate').click();
    }
    renderClientMode();
  });
  for (const id of ['profile-header', 'profile-query', 'profile-ua-enabled', 'profile-header-name', 'profile-ua-secret']) {
    get(id).addEventListener('input', renderClientMode);
  }
  get('profile-age-generate').addEventListener('click', () => desk.generateAgeKey('profile-age-key', 'profile-message'));
  get('profile-mixin').addEventListener('click', () => {
    const slots = active?.slots.filter(slot => slot.enabled) ?? [];
    if (!slots.length) { report('profile-message', '请先启用槽位。', 'error'); return; }
    const lines = ['# Nikki Mixin：将私钥填入以下占位符。',
      '# 顶层也加密时，在客户端本地设置 CLASH_AGE_SECRET_KEY。', 'proxy-providers:'];
    slots.forEach((_, index) => lines.push('  pool-' + letters(index + 1) + ':', '    age-secret-key: "<填入本地私钥>"'));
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
  async function scan(trigger, profileId, slotId) {
    if (scanInProgress) return;
    const controls = [...new Set([get('status-refresh'), get('monitor-refresh'), trigger])];
    for (const control of controls) {
      control.disabled = true;
      if (control === trigger || !slotId) control.setAttribute('aria-busy', 'true');
    }
    report('monitor-status', slotId ? '正在重测槽位…' : '正在检测已启用的订阅槽位…');
    try {
      await loadDashboard(true, profileId, slotId);
      report('monitor-status', '订阅检测完成。', 'success');
      await desk.refreshSnapshots();
    } catch (error) { report('monitor-status', error.message, 'error'); }
    finally {
      for (const control of controls) {
        control.disabled = false;
        control.removeAttribute('aria-busy');
      }
    }
  }
  for (const id of ['status-refresh', 'monitor-refresh']) {
    get(id).addEventListener('click', event => scan(event.currentTarget));
  }
  async function updateInspection() {
    const control = get('inspection-enabled'), cycle = get('inspection-cycle');
    control.disabled = cycle.disabled = true;
    try {
      const result = await api('/desk/sub-status/schedule', 'PUT', { enabled: control.checked, intervalHours: Number(cycle.value) });
      dashboard.inspection = { ...dashboard.inspection, ...result };
      await loadDashboard();
      report('monitor-status', '自动巡检设置已保存。', 'success');
    } catch (error) { report('monitor-status', error.message, 'error'); }
    finally { control.disabled = false; fillInspection(dashboard.inspection); }
  }
  get('inspection-enabled').addEventListener('change', updateInspection);
  get('inspection-cycle').addEventListener('change', updateInspection);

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

  globalThis.addEventListener('desk-snapshots-loaded', () => { applySnapshotHealth(); renderDashboard(); renderSlots(); });
  globalThis.addEventListener('desk-restore-complete', () => {
    loadProfiles(active?.saved ? active.id : undefined).catch(error => report('profile-message', error.message, 'error'));
    loadDashboard().catch(error => report('monitor-status', error.message, 'error'));
  });
  loadProfiles().catch(error => report('profile-message', error.message, 'error'));
  loadDashboard().catch(error => report('monitor-status', error.message, 'error'));
  api('/desk/alerts').then(fillAlerts).catch(error => report('alert-message', error.message, 'error'));
})();
`;
