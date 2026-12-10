export const deskStyle = String.raw`
:root{
  color-scheme:light;
  --bg:#f8fafc;--surface:#fff;--surface-soft:#f3f6fa;--border:#dce4ed;
  --text:#172337;--secondary:#43556b;--muted:#52647a;--primary:#0f766e;--primary-hover:#0b635c;
  --primary-text:#0d6259;--primary-soft:#e7f5f2;--focus:#168f84;--on-primary:#fff;
  --ok:#17634a;--ok-bg:#e5f5eb;--warn:#8a4b10;--warn-bg:#fff2dd;--warn-line:#d89836;
  --bad:#a1283e;--bad-bg:#fdf0f2;--bad-line:#d65a72;--danger-hover:#ac2741;--danger-border:#efc4cd;
  --ai:#5840a4;--ai-bg:#eee9fe;--daily:#095e79;--daily-bg:#e5f4fa;
  --radius:8px;--radius-lg:12px;--space:16px;--gap:20px;
  --shadow:0 1px 2px #142a4710;--shadow-raised:0 12px 32px #1029461a;
}
:root[data-theme="dark"]{color-scheme:dark}
@media(prefers-color-scheme:dark){:root:not([data-theme]){color-scheme:dark}}
:root{
  --bg:light-dark(#f8fafc,#101620);--surface:light-dark(#fff,#17212d);--surface-soft:light-dark(#f3f6fa,#1e2b3b);
  --border:light-dark(#dce4ed,#354458);--text:light-dark(#172337,#edf3fa);
  --secondary:light-dark(#43556b,#c6d2e1);--muted:light-dark(#52647a,#a9bbcf);
  --primary:light-dark(#0f766e,#69d6c4);--primary-hover:light-dark(#0b635c,#92e8d9);
  --primary-text:light-dark(#0d6259,#8ae7d7);--primary-soft:light-dark(#e7f5f2,#173a36);
  --focus:light-dark(#168f84,#89decf);--on-primary:light-dark(#fff,#102d29);
  --ok:light-dark(#17634a,#9ce6bb);--ok-bg:light-dark(#e5f5eb,#203d34);
  --warn:light-dark(#8a4b10,#ffd58b);--warn-bg:light-dark(#fff2dd,#453520);--warn-line:light-dark(#d89836,#eca850);
  --bad:light-dark(#a1283e,#ffb5c3);--bad-bg:light-dark(#fdf0f2,#472b37);--bad-line:light-dark(#d65a72,#f18299);
  --danger-hover:light-dark(#ac2741,#a22f4b);--danger-border:light-dark(#efc4cd,#775060);
  --ai:light-dark(#5840a4,#d7c8ff);--ai-bg:light-dark(#eee9fe,#383055);
  --daily:light-dark(#095e79,#94d6f2);--daily-bg:light-dark(#e5f4fa,#193745);
  --shadow:0 1px 2px light-dark(#142a4710,#02060c54);--shadow-raised:0 12px 32px light-dark(#1029461a,#0006);
}
*{box-sizing:border-box}
[hidden]{display:none!important}
html{scroll-padding-top:100px}
body{margin:0;background:var(--bg);color:var(--text);font:14px/1.55 system-ui,"Microsoft YaHei UI",sans-serif}
h1,h2,h3,p{margin:0}
h1{font-size:23px;line-height:1.35;letter-spacing:-.025em}
h2{font-size:16px;line-height:1.4}h3{font-size:14px}
small,.hint{color:var(--muted);font-size:12px}
a{color:var(--primary-text);text-underline-offset:3px}
strong,code,time{overflow-wrap:anywhere}
:focus-visible{outline:2px solid var(--focus);outline-offset:3px}
button,input,select,textarea{font:inherit}
.layout{width:min(100% - 48px,1180px);margin-inline:auto}
.topbar{position:sticky;top:0;z-index:3;background:var(--surface);border-bottom:1px solid var(--border)}
.topbar-inner{min-height:72px;display:grid;grid-template-columns:1fr auto 1fr;gap:14px;align-items:center}
.brand{display:flex;align-items:center;gap:11px;min-width:0}
.brand-name{font-size:15px;font-weight:750;line-height:1.2;white-space:nowrap}
.brand-mark{width:36px;height:36px;flex:none;display:inline-grid;place-items:center;background:var(--primary);color:var(--on-primary);border-radius:10px}
.brand-mark::before{content:"";width:17px;height:13px;border:1.5px solid currentColor;border-radius:3px;background:linear-gradient(currentColor,currentColor) 0 3px/100% 1px no-repeat;box-shadow:2px 2px 0 -1px var(--primary),3px 3px 0 -1px currentColor;transform:translate(-1px,-1px)}
.topbar-actions{display:flex;justify-content:flex-end;align-items:center;gap:6px;white-space:nowrap}
.tabs{display:flex;align-items:stretch;gap:5px;align-self:stretch;min-width:0}
.tab.btn-ghost{border-radius:0;border:0;border-bottom:2px solid transparent;margin-bottom:-1px;white-space:nowrap;color:var(--secondary);background:transparent;padding:0 11px;font-weight:600;cursor:pointer}
.tab.btn-ghost:hover{color:var(--primary-text);background:var(--surface-soft)}
.tab.btn-ghost[aria-selected="true"]{border-bottom-color:var(--primary);color:var(--primary-text)}
.health-strip{display:flex;gap:5px;margin-top:5px;flex-wrap:wrap}
.health-count{display:inline-flex;align-items:center;gap:3px;color:var(--muted);font-size:10px;white-space:nowrap;font-variant-numeric:tabular-nums}
.health-count::before,.flag-dot::before{content:"";display:inline-block;width:6px;height:6px;border-radius:50%;background:currentColor}
.health-count[data-health="HEALTHY"]{color:var(--ok)}.health-count[data-health="WARNING"]{color:var(--warn)}.health-count[data-health="INVALID"]{color:var(--bad)}
.workspace{padding-block:24px 44px}
.section-heading{margin:0 0 var(--space);display:flex;align-items:flex-start;justify-content:space-between;gap:12px}
.section-heading p,.card-head p{margin-top:4px;color:var(--muted);font-size:13px}
.card{min-width:0;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);box-shadow:var(--shadow);padding:18px}
.card-head{display:flex;align-items:flex-start;justify-content:space-between;gap:14px;min-width:0}
.card-head + *{margin-top:14px}
.stack{display:grid;gap:var(--space);min-width:0;align-content:start}
.actions{display:flex;align-items:center;flex-wrap:wrap;gap:8px;min-width:0}
.btn-primary,.btn-secondary,.btn-ghost,.btn-danger{display:inline-flex;align-items:center;justify-content:center;gap:6px;border:1px solid transparent;min-height:36px;border-radius:var(--radius);padding:7px 11px;font-weight:650;line-height:1.3;cursor:pointer;transition:background-color .15s,box-shadow .15s,color .15s}
.btn-primary{background:var(--primary);color:var(--on-primary);border-color:var(--primary)}
.btn-primary:hover:not(:disabled){background:var(--primary-hover);border-color:var(--primary-hover)}
.btn-secondary{background:var(--surface);color:var(--text);border-color:var(--border);box-shadow:var(--shadow)}
.btn-secondary:hover:not(:disabled){background:var(--surface-soft);box-shadow:var(--shadow-raised)}
.btn-ghost{background:transparent;color:var(--secondary)}
.btn-ghost:hover:not(:disabled){background:var(--surface-soft);color:var(--text)}
.btn-danger{background:var(--surface);color:var(--bad);border-color:var(--danger-border)}
.btn-danger:hover:not(:disabled){background:var(--danger-hover);border-color:var(--danger-hover);color:#fff}
button:disabled{opacity:.48;cursor:default;box-shadow:none}
.icon-btn{min-width:34px;padding:5px 7px;font:600 16px/1.2 system-ui,sans-serif}
#theme-toggle .theme-icon{font-size:17px;line-height:1}
.field,.desk-fields>label,.slot-fields>label{display:grid;gap:5px;min-width:0;font-size:12px;font-weight:650;color:var(--secondary);align-content:start}
input:not([type="checkbox"]),select,textarea{min-width:0;width:100%;border-radius:var(--radius);border:1px solid var(--border);background:var(--surface);color:var(--text);padding:8px 10px;font-size:14px;font-weight:400;line-height:1.4}
input:not([type="checkbox"]),select{min-height:38px}
textarea{resize:vertical}
input::placeholder,textarea::placeholder{color:var(--muted);opacity:.82}
input[readonly]{background:var(--surface-soft)}
input[type="url"],.secret-value{font-family:ui-monospace,Consolas,monospace;font-size:12px!important}
.form-grid,.desk-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 14px;align-items:start}
.field-wide{grid-column:1/-1}
.switch{display:inline-flex;align-items:center;gap:7px;font-size:12px;font-weight:650;color:var(--secondary);cursor:pointer}
.switch input{appearance:none;position:relative;width:34px;height:20px;margin:0;flex:none;border:1px solid var(--border);border-radius:999px;background:var(--surface-soft);cursor:pointer}
.switch input::after{content:"";width:12px;height:12px;position:absolute;inset:3px auto auto 3px;background:var(--muted);border-radius:50%;transition:transform .15s}
.switch input:checked{background:var(--primary);border-color:var(--primary)}
.switch input:checked::after{transform:translateX(14px);background:var(--on-primary)}
.status-line{white-space:pre-wrap;overflow-wrap:anywhere;color:var(--muted);font-size:12px;line-height:1.55}
.status-line:empty{display:none}
form + .status-line:not(:empty){margin-top:8px}
.status-line[data-tone="error"]{color:var(--bad)}
.status-line[data-tone="success"]{color:var(--ok)}
.notice-error[data-tone="error"]:not(:empty){padding:9px 11px;border-radius:var(--radius);border-left:3px solid var(--bad-line);background:var(--bad-bg)}
#desk-alert-banner{margin-bottom:var(--gap);display:flex;justify-content:space-between;align-items:flex-start;gap:10px;min-width:0;border-radius:var(--radius);border:1px solid var(--border);border-left:4px solid var(--warn-line);background:var(--warn-bg);color:var(--warn);padding:10px 13px}
#desk-alert-banner[data-health="INVALID"]{border-left-color:var(--bad-line);background:var(--bad-bg);color:var(--bad)}
#desk-alert-banner>div{min-width:0}.alert-items{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0 0;padding:0;list-style:none}
.alert-items button{max-width:100%;text-align:left;justify-content:flex-start;color:inherit;min-height:28px;padding:4px 7px;font-size:12px;overflow-wrap:anywhere}
.alert-items button:hover:not(:disabled){color:inherit;background:var(--surface)}
.profile-layout{display:grid;grid-template-columns:260px minmax(0,1fr);align-items:start;gap:var(--gap)}
.profile-sidebar{padding:12px;position:sticky;top:88px}
.profile-sidebar .btn-secondary{width:100%}
.profile-nav{display:grid;gap:6px;margin-top:10px}
.profile-card{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 8px;width:100%;text-align:left;background:var(--surface);border:1px solid var(--border);border-radius:var(--radius);color:var(--text);padding:9px;cursor:pointer}
.profile-card:hover{background:var(--surface-soft)}
.profile-card[aria-pressed="true"]{background:var(--primary-soft);border-color:var(--focus)}
.profile-card strong{grid-column:1/2;font-size:13px;overflow-wrap:anywhere}
.profile-card small{grid-column:1/2;font-size:11px;overflow-wrap:anywhere}
.profile-card .pill{grid-column:2;grid-row:1/3;align-self:center}
.flag-dot{margin-right:5px;color:var(--muted)}.flag-dot[data-enabled="true"]{color:var(--ok)}
.pill{display:inline-flex;align-items:center;gap:4px;padding:2px 7px;border-radius:999px;font-size:11px;line-height:1.5;font-weight:650;background:var(--surface-soft);color:var(--secondary);max-width:100%;overflow-wrap:anywhere}
.pill[data-health="HEALTHY"]{background:var(--ok-bg);color:var(--ok)}.pill[data-health="WARNING"]{background:var(--warn-bg);color:var(--warn)}.pill[data-health="INVALID"]{background:var(--bad-bg);color:var(--bad)}
.pill[data-role="ai"]{background:var(--ai-bg);color:var(--ai)}.pill[data-role="backup"]{background:var(--warn-bg);color:var(--warn)}.pill[data-role="daily"]{background:var(--daily-bg);color:var(--daily)}
.profile-intro{display:flex;gap:12px;justify-content:space-between;align-items:center;flex-wrap:wrap}
.profile-intro .actions{margin-left:auto}
.profile-intro + .desk-fields{margin-top:12px}.profile-enabled{margin-top:12px}
.placeholder{min-height:150px;display:grid;align-content:center;justify-items:start;gap:6px}
.placeholder p{color:var(--muted)}
.slot-list{display:grid;gap:8px}
.slot-empty{font-size:13px;color:var(--muted)}
.slot-row{border:1px solid var(--border);padding:10px 12px;border-radius:var(--radius);background:var(--surface)}
.slot-row + .slot-row{margin-top:0}
.slot-top{display:grid;grid-template-columns:92px minmax(90px,.8fr) minmax(140px,1.7fr) auto;align-items:center;gap:10px;min-width:0}
.slot-labels{display:flex;align-items:center;gap:5px;white-space:nowrap}.slot-number{font:650 12px ui-monospace,monospace;color:var(--muted)}
.slot-identity,.slot-health>.health-mini{display:grid;gap:2px;min-width:0;overflow-wrap:anywhere}
.slot-identity strong{font:700 13px ui-monospace,monospace}
.slot-tools{flex-wrap:nowrap;gap:5px}
.slot-tools button{min-height:34px;padding-inline:8px}
.slot-row:has([aria-expanded="true"]){border-color:var(--focus);background:var(--surface-soft)}
.slot-fields{display:grid;grid-template-columns:repeat(2,minmax(0,1fr)) auto;gap:8px 10px;margin-top:11px;padding-top:11px;border-top:1px solid var(--border);align-items:end}
.slot-bottom{display:flex;justify-content:flex-end}
.health-mini{display:flex;align-items:center;gap:6px;justify-self:start;flex-wrap:wrap;min-width:0}
progress{appearance:none;border:0;accent-color:var(--primary);height:8px;width:100%}
progress::-webkit-progress-bar{border-radius:999px;background:var(--surface-soft)}
progress::-webkit-progress-value{border-radius:999px;background:var(--primary)}
progress::-moz-progress-bar{border-radius:999px;background:var(--primary)}
[data-health="WARNING"] progress::-webkit-progress-value{background:var(--warn-line)}
[data-health="INVALID"] progress::-webkit-progress-value{background:var(--bad-line)}
[data-health="WARNING"] progress::-moz-progress-bar{background:var(--warn-line)}
[data-health="INVALID"] progress::-moz-progress-bar{background:var(--bad-line)}
.health-mini progress{width:52px;height:6px;flex:none}
.health-dot::before{content:'';display:inline-block;width:.46rem;height:.46rem;margin-inline-end:.35rem;border-radius:50%;background:currentColor;vertical-align:.05em}
.add-slot{width:100%;margin-top:10px;border-style:dashed;min-height:42px;color:var(--primary-text)}
.advanced{padding:0}
.advanced>summary{cursor:pointer;padding:14px 18px;font-weight:700}
.advanced-content{border-top:1px solid var(--border);padding:14px 18px;display:grid;gap:12px}
.client-modes{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;border:0;margin:0;padding:0;min-width:0}
.client-modes label{display:flex;align-items:flex-start;gap:7px;cursor:pointer;padding:10px 8px;border:1px solid var(--border);border-radius:var(--radius)}
.client-modes label:has(:checked){background:var(--primary-soft);border-color:var(--focus);color:var(--primary-text)}
.client-modes input{width:auto;min-height:0;margin-top:3px;accent-color:var(--primary)}
.client-modes small,.client-modes strong{display:block}
.profile-extra{border-top:1px solid var(--border);padding-top:9px}
.profile-extra summary,.library-manage summary{cursor:pointer;color:var(--secondary)}
.profile-extra .desk-fields,.profile-extra .convert-options{margin-block:10px}
#profile-header-actions p{margin-top:5px}
.convert-options{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}
.save-bar{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap;padding:12px 14px}
.fetch-grid{grid-template-columns:minmax(115px,1fr) minmax(175px,2fr) minmax(150px,1.3fr) auto;align-items:end}
.fetch-grid>.btn-primary{min-height:38px}
.permanent{margin-top:12px;display:grid;gap:7px;overflow-wrap:anywhere}
.subscription-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin-top:12px}
.snapshot-card{display:grid;gap:10px;align-content:start;padding:13px}
.snapshot-card .actions{margin-top:1px}
.snapshot-meta{display:flex;flex-wrap:wrap;gap:5px}
.snapshot-card h3{overflow-wrap:anywhere;line-height:1.45}
.quota{display:grid;gap:4px}
.quota-row{display:flex;justify-content:space-between;align-items:center;gap:6px}
.secret-row{display:flex;align-items:center;gap:4px}
.secret-row input{flex:1 1 0;min-height:34px}.secret-row button{flex:none;white-space:nowrap}
.change-inline{display:grid;gap:7px}
.lab-grid,.monitor-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:var(--gap);align-items:start}
.rule-input{min-height:264px;font:13px/1.7 ui-monospace,Consolas,monospace}
.rule-list{display:grid;gap:10px;max-height:550px;overflow:auto;padding:3px;margin:-3px}
.rule-card{padding:12px;border:1px solid var(--border);border-radius:var(--radius);display:grid;gap:8px}
.rule-card strong{font-family:ui-monospace,Consolas,monospace;line-height:1.55}
.rule-groups{display:flex;gap:5px;flex-wrap:wrap}
.rule-card summary{color:var(--muted);cursor:pointer;font-size:12px}
.rule-card details .rule-groups{padding-top:6px}
.rule-card .pill[data-match="true"]{background:var(--ok-bg);color:var(--ok)}
.rule-card .pill[data-match="true"]:nth-child(even){background:var(--daily-bg);color:var(--daily)}
.health-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:9px;margin-bottom:12px}
.health-stat{background:var(--surface-soft);border:1px solid var(--border);border-radius:var(--radius);padding:8px 10px}
.health-stat strong{display:block;font-size:22px;line-height:1.25;font-variant-numeric:tabular-nums}
.health-stat[data-health="HEALTHY"] strong{color:var(--ok)}.health-stat[data-health="WARNING"] strong{color:var(--warn)}.health-stat[data-health="INVALID"] strong{color:var(--bad)}
.status-list{display:grid;gap:7px}
.status-row{display:grid;grid-template-columns:minmax(120px,1fr) minmax(130px,2fr) auto;align-items:center;gap:10px;padding:9px 10px;border:1px solid var(--border);border-radius:var(--radius);scroll-margin-top:10px}
.status-row>button{justify-self:start}
.status-row .status-title{min-width:0;overflow-wrap:anywhere}
.desk-status{display:grid;gap:4px;min-width:0}
.inspection-toolbar,.inspection-dates{display:flex;flex-wrap:wrap;align-items:center;gap:9px 15px;padding:10px 0}
.inspection-cycle{display:flex;align-items:center;gap:6px;color:var(--secondary);font-size:13px;white-space:nowrap}
.inspection-dates{padding-top:0;color:var(--muted);font-size:12px}
.inspection-dates b{color:var(--text);white-space:nowrap}
button[aria-busy="true"]::before{content:'';display:inline-block;width:.8em;height:.8em;margin-inline-end:.45em;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:desk-spin .7s linear infinite}
@keyframes desk-spin{to{transform:rotate(360deg)}}
.toast-region{position:fixed;z-index:6;right:20px;top:84px;width:min(360px,calc(100% - 40px));display:grid;gap:6px;pointer-events:none}
.toast{display:flex;align-items:flex-start;gap:8px;min-width:0;overflow-wrap:anywhere;border:1px solid var(--border);border-left:4px solid var(--ok);border-radius:var(--radius);background:var(--surface);color:var(--text);box-shadow:var(--shadow-raised);padding:10px 11px}
.toast[data-tone="error"]{border-left-color:var(--bad-line)}
.toast-mark{color:var(--ok);flex:none;font-weight:800}.toast[data-tone="error"] .toast-mark{color:var(--bad)}
.login-layout{min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 50% 22%,var(--primary-soft),transparent 53%),var(--bg)}
.login-card{width:min(100%,420px);background:var(--surface);border:1px solid var(--border);border-radius:var(--radius-lg);box-shadow:var(--shadow-raised);padding:30px}
.login-card .brand-mark{width:44px;height:44px;margin-bottom:16px}
.login-card h1{margin-bottom:5px}
.login-card>p{color:var(--muted);margin-bottom:20px}
.login-card form{display:grid;gap:12px}
.login-card form>.btn-primary{width:100%;min-height:40px}
.library-rows{display:grid;grid-template-columns:minmax(0,1fr)}
.library-toolbar{padding:10px;border:1px solid var(--border);border-radius:var(--radius);background:var(--surface)}
.library-select{display:flex;align-items:center;gap:7px;min-width:0}
.library-select input{width:16px;min-height:16px;margin:0;flex:none;accent-color:var(--primary)}
#library-batch-status{overflow-wrap:anywhere}
.library-rows .snapshot-card{grid-template-columns:minmax(100px,1fr) minmax(100px,1fr) minmax(180px,1.6fr);align-items:start}
.library-rows .snapshot-card>.actions,.library-manage{grid-column:1/-1}
.library-manage{font-size:12px;border-top:1px solid var(--border);padding-top:7px}
.library-manage .actions,.library-manage .library-key{margin-top:6px}
.library-identity,.library-traffic,.library-key,.library-schedule{display:grid;gap:5px;min-width:0;overflow-wrap:anywhere}
.library-rows .card-head + *{margin-top:0}
@media(max-width:760px){
  .library-rows .snapshot-card{grid-template-columns:repeat(2,minmax(0,1fr))}
  .library-rows .snapshot-card>.actions{justify-content:flex-start}
}
@media(max-width:365px){.library-rows .snapshot-card{grid-template-columns:minmax(0,1fr)}}
@media(max-width:1080px){
  .topbar-inner{grid-template-columns:1fr auto;gap:0 10px;padding-top:9px}
  .tabs{grid-row:2;grid-column:1/-1;min-height:42px}
  .tab.btn-ghost{padding-inline:12px}
  .topbar-actions{grid-row:1;grid-column:2}
  html{scroll-padding-top:122px}.profile-sidebar{top:110px}
}
@media(max-width:880px){
  .profile-layout{grid-template-columns:210px minmax(0,1fr);gap:12px}
  .subscription-grid:not(.library-rows){grid-template-columns:repeat(2,minmax(0,1fr))}
  .fetch-grid{grid-template-columns:repeat(2,minmax(0,1fr))}
  .slot-fields{grid-template-columns:repeat(2,minmax(0,1fr))}
  .slot-top{grid-template-columns:auto minmax(90px,1fr) auto}
  .slot-top>.slot-health{grid-column:1/-1;grid-row:2}
  .slot-health>.health-mini{display:flex;gap:6px}
}
@media(max-width:680px){
  .layout{width:calc(100% - 24px)}
  .workspace{padding-top:15px}
  .topbar-actions{gap:2px}
  .topbar-actions button{font-size:11px;padding-inline:6px;min-height:34px}
  .brand{gap:6px}.brand-name{font-size:13px}.brand-mark{width:29px;height:29px;border-radius:8px}
  .tabs{justify-content:space-between;gap:2px}
  .tab.btn-ghost{flex:1;padding-inline:3px;font-size:12px}
  .health-count{font-size:9px}.health-strip{gap:4px;margin-top:3px}
  .profile-layout,.lab-grid,.monitor-grid{grid-template-columns:minmax(0,1fr);gap:12px}
  .profile-sidebar{position:static}
  .profile-nav{grid-template-columns:repeat(auto-fit,minmax(min(135px,100%),1fr))}
  .card{padding:13px}
  .advanced{padding:0}.advanced>summary,.advanced-content{padding:12px 13px}
  .profile-intro .actions{margin-left:0}
  .toast-region{top:108px;right:12px;width:min(320px,calc(100% - 24px))}
  .rule-list{max-height:none}
}
@media(max-width:440px){
  .subscription-grid,.fetch-grid,.status-row{grid-template-columns:minmax(0,1fr)}
  .convert-options,.health-stats{grid-template-columns:repeat(2,minmax(0,1fr))}
  .slot-top{grid-template-columns:auto 1fr}
  .slot-top>.slot-tools{grid-column:1/-1}
  .client-modes{grid-template-columns:repeat(2,minmax(0,1fr))}
  .login-card{padding:24px}
}
dialog.card{max-width:min(480px,calc(100vw - 28px));width:100%;color:var(--text);box-shadow:var(--shadow-raised)}
dialog.card:not([open]){display:none}
dialog::backdrop{background:#1016208a}
#qr-code svg{display:block;width:min(340px,100%);margin:auto;background:white;fill:black;shape-rendering:crispEdges}
.patch-line{display:grid;grid-template-columns:minmax(0,1fr) auto auto auto;gap:6px}
.audit-list{max-height:240px;overflow:auto;margin:0;padding-left:22px}
.backup-link{justify-self:start;text-decoration:none}
@media(prefers-reduced-motion:reduce){*,*::before,*::after{transition:none!important;scroll-behavior:auto!important;animation-duration:0s!important}}
`;
