export const blogPage = String.raw`<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <meta name="description" content="一些技术笔记、阅读摘记与日常观察。">
  <title>数字花园 / Notes</title>
  <style>
    :root{color-scheme:light dark;--paper:#f7f6f2;--card:#fffefa;--ink:#292e2b;--muted:#71796f;--line:#dddfd6;--accent:#49664f;--tag:#edf1e8}
    *{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.8 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif}
    main{max-width:920px;margin:auto;padding:0 32px}header{display:flex;align-items:center;justify-content:space-between;padding:32px 0;border-bottom:1px solid var(--line)}
    .brand{font:600 22px/1.2 Georgia,serif;letter-spacing:-1px}.brand span{color:var(--accent)}.caption{color:var(--muted);font-size:12px;letter-spacing:.12em}
    .intro{padding:76px 0 52px;max-width:640px}.eyebrow{font-size:12px;letter-spacing:.16em;text-transform:uppercase;color:var(--accent);margin:0 0 18px}
    h1{font-family:Georgia,"Songti SC",serif;font-weight:500;font-size:clamp(34px,6vw,52px);letter-spacing:-.04em;line-height:1.35;margin:0 0 20px}.lead{color:var(--muted);margin:0;max-width:440px}
    .section-label{display:flex;justify-content:space-between;align-items:center;margin-bottom:18px;color:var(--muted);font-size:12px;letter-spacing:.06em}.section-label strong{color:var(--ink);font-weight:500}
    .entries{display:grid;gap:16px}details{background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden}summary{display:block;padding:26px 28px;cursor:pointer;list-style:none}summary::-webkit-details-marker{display:none}
    summary:focus-visible{outline:2px solid var(--accent);outline-offset:-4px;border-radius:12px}summary:hover h2{color:var(--accent)}.meta{display:flex;gap:14px;align-items:center;color:var(--muted);font-size:12px}
    .tag{padding:1px 8px;background:var(--tag);border-radius:4px;color:var(--accent)}h2{font-size:21px;font-weight:550;line-height:1.5;margin:13px 0 8px;letter-spacing:-.02em}
    .excerpt{color:var(--muted);font-size:14px;margin:0;max-width:660px}.read{display:flex;align-items:center;justify-content:space-between;margin-top:20px;font-size:12px;color:var(--accent)}.read b{font-size:20px;font-weight:400;transition:transform .15s}
    details[open] .read b{transform:rotate(45deg)}.prose{border-top:1px solid var(--line);margin:0 28px;padding:8px 0 22px;font-size:15px;max-width:72ch}.prose p{margin:18px 0}.prose code{font:13px ui-monospace,monospace;padding:2px 6px;background:var(--tag);border-radius:4px}
    footer{margin-top:58px;padding:26px 0 34px;border-top:1px solid var(--line);display:flex;justify-content:space-between;gap:16px;color:var(--muted);font-size:12px}
    @media(prefers-color-scheme:dark){:root{--paper:#171c19;--card:#1d231f;--ink:#e6e9df;--muted:#9ca79d;--line:#343d35;--accent:#a8c4a4;--tag:#2a352c}}
    @media(max-width:600px){main{padding:0 20px}header{padding:24px 0}.intro{padding:54px 0 38px}.caption{letter-spacing:.04em}summary{padding:22px}.prose{margin:0 22px}h2{font-size:19px}footer{flex-direction:column;gap:4px}}
    @media(prefers-reduced-motion:reduce){.read b{transition:none}}
  </style>
</head>
<body>
  <main>
    <header><div class="brand">notes<span>.</span></div><span class="caption">数字花园 / PERSONAL NOTES</span></header>
    <section class="intro" aria-label="简介">
      <p class="eyebrow">A small corner of the internet</p>
      <h1>把想法留在这里，<br>等它慢慢生长。</h1>
      <p class="lead">一些技术笔记、阅读摘记与日常观察。<br>不追求完整答案，只记录此刻的理解。</p>
    </section>
    <div class="section-label"><strong>最近写下的</strong><span>04 NOTES · 慢慢更新</span></div>
    <section class="entries" aria-label="文章列表">
      <details>
        <summary><div class="meta"><time datetime="2026-12-06">2026.12.06</time><span class="tag">技术</span><span>3 分钟</span></div>
          <h2>命令行里的小习惯，比新工具更有用</h2>
          <p class="excerpt">把复杂操作写成可以解释的几个步骤，下次再遇到同一件事，就不用从头回忆。</p><div class="read"><span>展开阅读全文</span><b aria-hidden="true">+</b></div></summary>
        <article class="prose"><p>最近整理工作目录，发现真正留下来的技巧往往很简单：先确认自己在哪个目录，再查看有哪些文件，最后才执行会改变内容的操作。</p>
          <p>对于偶尔才做一次的事情，我会留下一份很短的 <code>README</code>，写清输入、输出和容易忘记的前提。几行能读懂的说明，比一长串无法解释的命令更可靠。</p>
          <p>工具会更换，清晰的步骤却可以反复使用。减少一点临场猜测，也就为真正需要思考的问题留出了一点空间。</p></article>
      </details>
      <details>
        <summary><div class="meta"><time datetime="2026-12-02">2026.12.02</time><span class="tag">阅读</span><span>2 分钟</span></div>
          <h2>读完一本书之后，留下三句话</h2>
          <p class="excerpt">不再试着保存每一处划线，而是记下一个观点、一个问题，以及一个可以尝试的行动。</p><div class="read"><span>展开阅读全文</span><b aria-hidden="true">+</b></div></summary>
        <article class="prose"><p>以前读书，总担心漏掉重要内容，于是不断做标记。等到合上书，记下了很多句子，却很难说清它究竟改变了什么。</p>
          <p>现在给自己一个小限制：读完之后，只用三句话整理。第一句写最想带走的观点，第二句写仍然不确定的问题，第三句写未来一周能试一次的行动。</p>
          <p>这样得到的笔记不够全面，但更像自己的语言。下一次翻到它时，也更容易想起当时为什么觉得这本书值得读。</p></article>
      </details>
      <details>
        <summary><div class="meta"><time datetime="2026-11-27">2026.11.27</time><span class="tag">日常</span><span>2 分钟</span></div>
          <h2>把桌面留给当前这一件事</h2>
          <p class="excerpt">整理不一定意味着全部归档，有时只是让眼前需要完成的事情，变得更容易开始。</p><div class="read"><span>展开阅读全文</span><b aria-hidden="true">+</b></div></summary>
        <article class="prose"><p>一个干净的桌面并不能解决所有拖延，但它至少减少了几次不必要的选择。开始写作前，把无关的窗口关掉，把需要的材料放在同一个地方。</p>
          <p>我会给当天留一个临时文件夹，放草稿、截图和待处理的小文件。完成工作后，再用几分钟决定哪些保留、哪些可以删掉。</p>
          <p>不需要为了整理建立庞大的系统。一个能在疲惫时仍然愿意执行的小习惯，通常已经足够好。</p></article>
      </details>
      <details>
        <summary><div class="meta"><time datetime="2026-11-22">2026.11.22</time><span class="tag">随想</span><span>2 分钟</span></div>
          <h2>给周末留一段离线时间</h2>
          <p class="excerpt">走一条熟悉的路，不急着拍照，也不急着把所有空隙填满。</p><div class="read"><span>展开阅读全文</span><b aria-hidden="true">+</b></div></summary>
        <article class="prose"><p>有时候，一周里最清楚的想法并不是坐在屏幕前得到的，而是在回家的路上、等待水烧开时，或者散步经过一棵树的时候慢慢出现。</p>
          <p>所以开始尝试给周末留一小段空白：没有任务清单，也不规定必须想明白什么。带一本书出门，或者只是沿着熟悉的路走一圈。</p>
          <p>空白并不等于浪费。它让注意力从不断接收信息，回到观察自己的生活。</p></article>
      </details>
    </section>
    <footer><span>© 2026 Notes · 数字花园</span><span>保持好奇，慢慢记录。</span></footer>
  </main>
</body>
</html>`;
