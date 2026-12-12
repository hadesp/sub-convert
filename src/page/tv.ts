const styles = String.raw`
:root{color-scheme:light dark;--paper:#f3f6f5;--surface:#fff;--ink:#17322b;--muted:#536760;--line:#d8e3de;--accent:#176452;--button-text:#fff;--error:#a92d35}
@media(prefers-color-scheme:dark){:root{--paper:#101b18;--surface:#162620;--ink:#e2f1eb;--muted:#a2b8af;--line:#334b42;--accent:#78dabb;--button-text:#12251d;--error:#ffa1a7}}
*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:15px/1.55 system-ui,sans-serif}
main{width:min(100% - 2rem,48rem);margin:clamp(2rem,8vw,5rem) auto}.login{width:min(100% - 2rem,24rem)}
header,.file-row,.row-actions{display:flex;align-items:center;justify-content:space-between;gap:.75rem}
h1,h2,p{margin:0}h1{font-size:clamp(1.5rem,4vw,2rem);line-height:1.2}h2{font-size:1.1rem}
.panel{margin:1.2rem 0;background:var(--surface);padding:clamp(1rem,4vw,1.5rem);border:1px solid var(--line);border-radius:1rem}
.fields{display:grid;grid-template-columns:1fr 1fr;gap:1rem;margin:1rem 0}.file-field{grid-column:1/-1}
label{display:grid;gap:.35rem;font-weight:600;min-width:0}
input,button{font:inherit;border:1px solid var(--line);border-radius:.5rem}
input{width:100%;min-width:0;padding:.6rem .7rem;background:var(--paper);color:var(--ink)}
button{cursor:pointer;padding:.48rem .75rem;background:var(--surface);color:var(--ink);white-space:nowrap;font-weight:600}
button.primary{background:var(--accent);color:var(--button-text);border-color:var(--accent)}
button.danger{color:var(--error)}button:disabled{opacity:.55;cursor:wait}a{color:var(--accent)}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
small,.muted{color:var(--muted);font-weight:400}.status{min-height:1.6em;margin-top:.75rem}.status[data-error=true]{color:var(--error)}
ul{list-style:none;margin:.7rem 0 0;padding:0}.file-row{border-top:1px solid var(--line);padding:.85rem 0}
.file-name{font-weight:650;overflow-wrap:anywhere}.file-info{min-width:0}.login form{display:grid;gap:1rem;margin-top:1rem}
@media(max-width:34rem){.fields{grid-template-columns:1fr}.file-row{align-items:flex-start;flex-direction:column}.row-actions{flex-wrap:wrap;justify-content:flex-start}}
`;

function page(title: string, layout: string, body: string): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="robots" content="noindex,nofollow">
    <title>${title}</title>
    <style>${styles}</style>
</head>
<body><main class="${layout}">${body}</main></body>
</html>`;
}

export function tvLoginPage(failed = false): string {
  const error = failed
    ? '<p class="status" data-error="true" role="alert">主密码错误。</p>'
    : '';
  return page(
    '文件托管登录',
    'login',
    `
<section class="panel">
    <h1>文件托管登录</h1>
    <form id="tv-login-form" method="post" action="/tv/login">
        <label>主密码<input name="password" type="password" autocomplete="current-password" required></label>
        ${error}
        <button class="primary" type="submit">登录</button>
    </form>
</section>`
  );
}

const controls = String.raw`
<script>
const form = document.getElementById('tv-upload-form');
const uploadButton = document.getElementById('upload-button');
const status = document.getElementById('status');
const list = document.getElementById('files');
const empty = document.getElementById('empty');
const files = new Map();
let lastFilename = '';

function notify(text, isError = false) {
    status.textContent = text;
    status.dataset.error = String(isError);
}

async function api(path, options) {
    const response = await fetch(path, { credentials: 'same-origin', cache: 'no-store', ...options });
    const result = await response.json();
    if (!response.ok) {
        if (response.status === 401) location.assign('/tv');
        throw new Error(result.message || '请求失败。');
    }
    return result;
}

function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    if (className) node.className = className;
    return node;
}

function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1048576) return (bytes / 1024).toFixed(1) + ' KiB';
    return (bytes / 1048576).toFixed(1) + ' MiB';
}

function render() {
    empty.hidden = files.size > 0;
    empty.textContent = '还没有文件。';
    const sorted = [...files.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.filename.localeCompare(b.filename));
    list.replaceChildren(...sorted.map(file => {
        const row = element('li', '', 'file-row');
        const info = element('div', '', 'file-info');
        const time = element('time', new Date(file.updatedAt).toLocaleString('zh-CN'));
        time.dateTime = file.updatedAt;
        const metadata = element('small', formatSize(file.size) + ' · ');
        metadata.append(time);
        info.append(element('div', file.filename, 'file-name'), metadata);

        const actions = element('div', '', 'row-actions');
        const link = element('a', '打开');
        link.href = file.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        const copy = element('button', '复制直链');
        copy.addEventListener('click', async () => {
            try {
                await navigator.clipboard.writeText(file.url);
                notify('已复制 ' + file.filename + ' 的直链。');
            } catch {
                notify('无法访问剪贴板，可右键「打开」复制链接。', true);
            }
        });
        const remove = element('button', '删除', 'danger');
        remove.addEventListener('click', async () => {
            if (!confirm('删除 ' + file.filename + '？')) return;
            remove.disabled = true;
            try {
                await api('/tv/file/' + encodeURIComponent(file.filename), { method: 'DELETE' });
                files.delete(file.filename);
                render();
                notify('已删除 ' + file.filename + '。');
            } catch (error) {
                notify(error.message, true);
            } finally {
                remove.disabled = false;
            }
        });
        actions.append(link, copy, remove);
        row.append(info, actions);
        return row;
    }));
}

form.elements.file.addEventListener('change', () => {
    const current = form.elements.file.files[0]?.name || '';
    if (!form.elements.filename.value || form.elements.filename.value === lastFilename) {
        form.elements.filename.value = current;
    }
    lastFilename = current;
});

form.addEventListener('submit', async event => {
    event.preventDefault();
    uploadButton.disabled = true;
    notify('正在上传…');
    try {
        const saved = await api('/tv/upload', { method: 'POST', body: new FormData(form) });
        files.set(saved.filename, saved);
        render();
        form.reset();
        lastFilename = '';
        notify('已上传 ' + saved.filename + '。');
    } catch (error) {
        notify(error.message, true);
    } finally {
        uploadButton.disabled = false;
    }
});

api('/tv/list').then(result => {
    for (const file of result.files) files.set(file.filename, file);
    render();
}).catch(error => {
    empty.hidden = true;
    notify(error.message, true);
}).finally(() => {
    uploadButton.disabled = false;
});
</script>
`;

export const tvPage = page(
  '文件上传托管',
  'dashboard',
  String.raw`
<header>
    <h1>文件上传托管</h1>
    <form method="post" action="/tv/logout"><button type="submit">退出登录</button></form>
</header>
<section class="panel" aria-labelledby="upload-heading">
    <h2 id="upload-heading">上传文件</h2>
    <form id="tv-upload-form" method="post" action="/tv/upload" enctype="multipart/form-data">
        <div class="fields">
            <label class="file-field">本地文件
                <input name="file" type="file" accept=".m3u,.m3u8,.json,.txt" required>
                <small>支持 M3U、M3U8、JSON、TXT，单个文件最多 8 MiB</small>
            </label>
            <label>托管文件名
                <input name="filename" maxlength="128" placeholder="jsyd.m3u" spellcheck="false">
                <small>重新上传同名文件会覆盖原内容</small>
            </label>
            <label>访问密码（可选）
                <input name="subKey" type="password" maxlength="128" autocomplete="new-password">
                <small>留空时自动生成，覆盖时保留原密码</small>
            </label>
        </div>
        <button id="upload-button" class="primary" type="submit" disabled>上传文件</button>
    </form>
    <p id="status" role="status" class="status" aria-live="polite"></p>
</section>
<section class="panel" aria-labelledby="files-heading">
    <h2 id="files-heading">已上传文件</h2>
    <p id="empty" class="muted">正在读取文件列表…</p>
    <ul id="files"></ul>
</section>
  ` + controls
);
