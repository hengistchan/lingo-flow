import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { chromium } from '@playwright/test'

const CHROME_BIN =
  process.env.CHROME_BIN || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined)

const COMMON_CSS = `
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 1280px;
  height: 800px;
  overflow: hidden;
  font-family: "Inter", "Noto Sans CJK SC", "Noto Sans CJK HK", -apple-system, BlinkMacSystemFont, sans-serif;
  -webkit-font-smoothing: antialiased;
}
:root {
  --paper: #faf8f5;
  --surface: #f2eee8;
  --card: #ffffff;
  --ink: #1a1918;
  --muted: #66605a;
  --accent: #c05a2e;
  --accent-soft: rgba(192, 90, 46, 0.12);
  --rule: #e4ded5;
  --code-bg: #f0ece4;
  --blue: #2563eb;
}
.dark {
  --paper: #191816;
  --surface: #22201d;
  --card: #24221f;
  --ink: #ece8e1;
  --muted: #a1998e;
  --accent: #d4764e;
  --accent-soft: rgba(212, 118, 78, 0.16);
  --rule: #34312c;
  --code-bg: #2b2824;
  --blue: #3b82f6;
}
body {
  background: var(--paper);
  color: var(--ink);
}
.topbar {
  height: 52px;
  background: var(--surface);
  border-bottom: 1px solid var(--rule);
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 0 24px;
}
.topbar-left {
  display: flex;
  align-items: center;
  gap: 12px;
}
.brand-badge {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  background: var(--accent);
  display: flex;
  align-items: center;
  justify-content: center;
  box-shadow: 0 1px 3px rgba(0,0,0,0.12);
}
.url-pill {
  background: var(--card);
  border: 1px solid var(--rule);
  border-radius: 999px;
  padding: 6px 16px;
  font-size: 13px;
  color: var(--muted);
  display: flex;
  align-items: center;
  gap: 8px;
}
.url-pill strong {
  color: var(--ink);
  font-weight: 600;
}
.topbar-right {
  display: flex;
  align-items: center;
  gap: 10px;
}
.ext-btn {
  height: 30px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--rule);
  background: var(--card);
  color: var(--ink);
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 7px;
}
.ext-btn.active {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.page-shell {
  max-width: 780px;
  margin: 0 auto;
  padding: 40px 32px 64px;
}
.eyebrow {
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--accent);
  margin-bottom: 10px;
}
h1 {
  font-size: 34px;
  line-height: 1.2;
  letter-spacing: -0.02em;
  font-weight: 750;
  margin-bottom: 8px;
}
h2 {
  font-size: 22px;
  line-height: 1.3;
  letter-spacing: -0.015em;
  font-weight: 700;
  margin-top: 26px;
  margin-bottom: 6px;
}
.src-p {
  font-size: 16px;
  line-height: 1.65;
  color: var(--ink);
  margin-top: 16px;
}
.lf-trans {
  display: block;
  margin: 7px 0 14px;
  padding-left: 13px;
  border-left: 2.5px solid rgba(192, 90, 46, 0.42);
  font-size: 15.5px;
  line-height: 1.68;
  color: var(--muted);
}
.dark .lf-trans {
  border-left-color: rgba(212, 118, 78, 0.5);
  color: #bfb7ac;
}
.lf-trans-h1 {
  font-size: 21px;
  font-weight: 600;
  line-height: 1.35;
  margin: 6px 0 18px;
  color: var(--muted);
  border-left-width: 3px;
}
.lf-trans-h2 {
  font-size: 16px;
  font-weight: 600;
  margin: 5px 0 12px;
}
code {
  font-family: "Liberation Mono", "Noto Sans Mono CJK SC", monospace;
  font-size: 0.88em;
  background: var(--code-bg);
  padding: 2px 6px;
  border-radius: 5px;
  color: var(--ink);
  border: 1px solid var(--rule);
}
.callout {
  margin: 18px 0;
  padding: 14px 18px;
  border-radius: 10px;
  background: rgba(192, 90, 46, 0.06);
  border: 1px solid rgba(192, 90, 46, 0.22);
  border-left: 4px solid var(--accent);
  font-size: 14.5px;
  line-height: 1.6;
}
.dark .callout {
  background: rgba(212, 118, 78, 0.09);
  border-color: rgba(212, 118, 78, 0.28);
}
.code-block {
  margin: 16px 0;
  padding: 16px 20px;
  border-radius: 10px;
  background: var(--code-bg);
  border: 1px solid var(--rule);
  font-family: "Liberation Mono", monospace;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--ink);
}
.code-block .kw { color: var(--accent); font-weight: 600; }
.code-block .cm { color: var(--muted); }
.pill {
  position: fixed;
  right: 26px;
  bottom: 24px;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 6px 7px;
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.96);
  color: #18181b;
  border: 1px solid rgba(24, 24, 27, 0.12);
  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14);
  font-size: 12.5px;
  font-weight: 500;
}
.dark .pill {
  background: rgba(34, 32, 29, 0.94);
  color: #f4f4f5;
  border-color: rgba(255, 255, 255, 0.14);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);
}
.pill-btn {
  padding: 6px 12px;
  border-radius: 999px;
  color: inherit;
}
.pill-btn.active {
  background: var(--accent);
  color: #ffffff;
  font-weight: 600;
}
.pill-close {
  padding: 6px 9px;
  opacity: 0.55;
}
.hover-highlight {
  background: rgba(37, 99, 235, 0.12);
  border-bottom: 2px solid var(--blue);
  border-radius: 3px;
  padding: 1px 2px;
}
.partial-group {
  margin: 10px 0 14px;
  padding: 10px 14px;
  border-radius: 8px;
  background: rgba(37, 99, 235, 0.06);
  border: 1px solid rgba(37, 99, 235, 0.22);
  border-left: 3px solid var(--blue);
  font-size: 14.5px;
  line-height: 1.6;
  color: var(--ink);
}
.partial-badge {
  display: inline-block;
  font-size: 11px;
  font-weight: 600;
  color: var(--blue);
  margin-bottom: 4px;
  letter-spacing: 0.02em;
}
/* Popup overlay */
.popup-card {
  position: fixed;
  top: 62px;
  right: 26px;
  width: 344px;
  background: var(--card);
  border: 1px solid var(--rule);
  border-radius: 14px;
  box-shadow: 0 18px 46px rgba(15, 23, 42, 0.18);
  padding: 18px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.popup-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.popup-title {
  display: flex;
  align-items: center;
  gap: 9px;
  font-size: 15px;
  font-weight: 700;
}
.status-chip {
  font-size: 11.5px;
  font-weight: 600;
  padding: 3px 9px;
  border-radius: 999px;
  background: rgba(22, 163, 74, 0.12);
  color: #15803d;
}
.field-label {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--muted);
  margin-bottom: 6px;
  display: block;
}
.select-box {
  width: 100%;
  padding: 9px 12px;
  border-radius: 9px;
  border: 1px solid var(--rule);
  background: var(--paper);
  color: var(--ink);
  font-size: 13.5px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}
.primary-btn {
  width: 100%;
  padding: 10px 14px;
  border-radius: 9px;
  background: var(--accent);
  color: #fff;
  font-size: 13.5px;
  font-weight: 600;
  text-align: center;
}
.seg-control {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 4px;
  background: var(--surface);
  border-radius: 9px;
  border: 1px solid var(--rule);
}
.seg-item {
  text-align: center;
  padding: 6px 4px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 500;
  color: var(--muted);
}
.seg-item.active {
  background: var(--card);
  color: var(--ink);
  font-weight: 600;
  box-shadow: 0 1px 3px rgba(0,0,0,0.08);
}
.toggle-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  padding: 4px 0;
}
.toggle {
  width: 34px;
  height: 20px;
  border-radius: 999px;
  background: var(--accent);
  position: relative;
}
.toggle::after {
  content: "";
  position: absolute;
  width: 14px;
  height: 14px;
  border-radius: 50%;
  background: #fff;
  top: 3px;
  right: 3px;
}
.popup-footer {
  display: flex;
  justify-content: space-between;
  padding-top: 10px;
  border-top: 1px solid var(--rule);
  font-size: 12px;
  color: var(--muted);
}
/* Options page */
.options-shell {
  display: grid;
  grid-template-columns: 248px 1fr;
  height: calc(800px - 52px);
}
.options-nav {
  background: var(--surface);
  border-right: 1px solid var(--rule);
  padding: 24px 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.nav-item {
  padding: 9px 12px;
  border-radius: 8px;
  font-size: 13.5px;
  font-weight: 500;
  color: var(--muted);
}
.nav-item.active {
  background: var(--card);
  color: var(--ink);
  font-weight: 600;
  border: 1px solid var(--rule);
}
.options-main {
  padding: 32px 44px;
  overflow: hidden;
}
.provider-grid {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 14px;
  margin: 18px 0 22px;
}
.provider-card {
  background: var(--card);
  border: 1px solid var(--rule);
  border-radius: 12px;
  padding: 16px;
}
.provider-card.selected {
  border-color: var(--accent);
  box-shadow: 0 0 0 2px var(--accent-soft);
}
.provider-name {
  font-size: 14.5px;
  font-weight: 700;
  margin-bottom: 4px;
}
.provider-desc {
  font-size: 12.5px;
  color: var(--muted);
  line-height: 1.5;
}
.provider-tag {
  display: inline-block;
  margin-top: 10px;
  font-size: 11px;
  font-weight: 600;
  padding: 2px 8px;
  border-radius: 999px;
  background: var(--accent-soft);
  color: var(--accent);
}
.settings-card {
  background: var(--card);
  border: 1px solid var(--rule);
  border-radius: 12px;
  padding: 20px;
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px 24px;
}
.setting-input {
  padding: 9px 12px;
  border-radius: 8px;
  border: 1px solid var(--rule);
  background: var(--paper);
  font-size: 13px;
  color: var(--ink);
}
`

const ICON_SVG_INLINE = `
<svg width="16" height="16" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
  <path d="M26 30h34M26 48h26M26 66h34" stroke="#ffffff" stroke-width="10" stroke-linecap="square"/>
  <path d="M70 66h32M70 84h22M70 102h32" stroke="rgba(255,255,255,0.68)" stroke-width="10" stroke-linecap="square"/>
  <path d="M32 92c19-1 30-10 35-25 5-14 17-22 34-24" stroke="#ffffff" stroke-width="11" stroke-linecap="square"/>
  <path d="M88 31l17 12-17 12" stroke="#ffffff" stroke-width="10" stroke-linecap="square" stroke-linejoin="miter"/>
</svg>
`

function wrapHtml(bodyHtml, isDark = false) {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>${COMMON_CSS}</style>
</head>
<body class="${isDark ? 'dark' : ''}">
${bodyHtml}
</body>
</html>`
}

function topbar(urlHost, urlPath, badgeText, activeBtn = false) {
  return `
  <div class="topbar">
    <div class="topbar-left">
      <div class="brand-badge">${ICON_SVG_INLINE}</div>
      <div class="url-pill"><strong>${urlHost}</strong><span>${urlPath}</span></div>
    </div>
    <div class="topbar-right">
      <div class="ext-btn ${activeBtn ? 'active' : ''}">
        <span style="width:8px;height:8px;border-radius:50%;background:var(--accent);display:inline-block;"></span>
        <span>${badgeText}</span>
      </div>
    </div>
  </div>`
}

function pill(locale, activeMode) {
  const labels =
    locale === 'zh-CN'
      ? { bilingual: '双语', 'translation-only': '译文', original: '原文' }
      : { bilingual: 'Bilingual', 'translation-only': 'Translated', original: 'Original' }
  return `
  <div class="pill">
    <span class="pill-btn ${activeMode === 'bilingual' ? 'active' : ''}">${labels.bilingual}</span>
    <span class="pill-btn ${activeMode === 'translation-only' ? 'active' : ''}">${labels['translation-only']}</span>
    <span class="pill-btn ${activeMode === 'original' ? 'active' : ''}">${labels.original}</span>
    <span class="pill-close">×</span>
  </div>`
}

function buildScreens(locale) {
  const zh = locale === 'zh-CN'

  // 1. Light bilingual reading
  const s1 = wrapHtml(`
    ${topbar('engineering.example.dev', '/guides/streaming-parsers', 'LingoFlow')}
    <div class="page-shell">
      <div class="eyebrow">${zh ? '技术长文 · 双语对照阅读' : 'TECHNICAL ESSAY · INLINE BILINGUAL READING'}</div>
      <h1>Designing Resilient Streaming Parsers</h1>
      <div class="lf-trans lf-trans-h1">设计高韧性的流式解析器</div>
      <p class="src-p">Modern web readers spend more time parsing incremental network chunks than rendering final frames. Keeping state transitions deterministic ensures that inline tokens like <code>Buffer.from()</code> and <code>TextDecoder</code> never corrupt multi-byte boundaries.</p>
      <div class="lf-trans">现代网页阅读器在解析增量网络数据块上花的时间，往往多于最终帧渲染。保持状态转换的确定性，可确保 <code>Buffer.from()</code> 与 <code>TextDecoder</code> 等行内代码标记永不破坏多字节边界。</div>
      <div class="callout">
        <strong>Local-first by design:</strong> LingoFlow translates visible paragraphs first and preserves code, links, and layout rhythm without altering the page structure.
        <div class="lf-trans" style="margin:6px 0 0;">本地优先设计：LingoFlow 优先翻译首屏可见段落，完整保留代码、链接与版面节奏，不破坏原有页面结构。</div>
      </div>
      <h2>Viewport-First Scheduling</h2>
      <div class="lf-trans lf-trans-h2">视口优先的懒加载调度</div>
      <p class="src-p">Instead of queuing hundreds of offscreen paragraphs at once, an <code>IntersectionObserver</code> with a 600px prefetch margin translates only what you are about to read—cutting latency and saving provider quota.</p>
      <div class="lf-trans">无需一次性把数百个屏外段落塞进队列，搭配 600px 预加载边距的 <code>IntersectionObserver</code> 只翻译即将进入视野的内容，显著降低延迟并节省翻译引擎额度。</div>
    </div>
    ${pill(locale, 'bilingual')}
  `, false)

  // 2. Dark technical documentation reading
  const s2 = wrapHtml(`
    ${topbar('docs.runtime.example', '/v2/architecture/cache-tiers', 'LingoFlow')}
    <div class="page-shell">
      <div class="eyebrow">${zh ? '深色模式 · 技术文档阅读' : 'DARK MODE · TECHNICAL DOCUMENTATION'}</div>
      <h1>Two-Tier Local Translation Cache</h1>
      <div class="lf-trans lf-trans-h1">双层本地翻译缓存架构</div>
      <p class="src-p">Repeat visits and display-mode toggles resolve synchronously from an in-page L1 memory LRU cache before querying IndexedDB, eliminating redundant network round-trips.</p>
      <div class="lf-trans">重复访问与模式切换会优先从页内 L1 内存 LRU 缓存同步命中，再回退查询本地 IndexedDB，彻底避免多余的网络往返请求。</div>
      <div class="code-block">
        <span class="cm">// Protected code blocks are never altered or sent to providers</span><br/>
        <span class="kw">const</span> cacheKey = buildTranslationCacheKey({<br/>
        &nbsp;&nbsp;textHash, sourceLang, targetLang, providerId, model<br/>
        })
      </div>
      <h2>Graceful Rate-Limit Backoff</h2>
      <div class="lf-trans lf-trans-h2">优雅的限流退避与恢复</div>
      <p class="src-p">When a translation provider returns HTTP 429, concurrent workers pause together with exponential backoff and staggered jitter instead of flooding the endpoint.</p>
      <div class="lf-trans">当翻译服务返回 HTTP 429 限流状态时，所有并发 worker 会共享暂停窗口，以指数退避与错峰抖动自动重试，避免瞬时请求冲击接口。</div>
    </div>
    ${pill(locale, 'bilingual')}
  `, true)

  // 3. Light translated-only + hover sentence translation
  const s3 = wrapHtml(`
    ${topbar('research.example.org', '/papers/reading-ergonomics', 'LingoFlow')}
    <div class="page-shell">
      <div class="eyebrow">${zh ? '纯译文模式 · 悬停句段快译（Alt+Shift+L）' : 'TRANSLATED MODE · HOVER SENTENCE TRANSLATION (ALT+SHIFT+L)'}</div>
      <h1>无干扰的跨语言沉浸阅读体验</h1>
      <p class="src-p" style="margin-top:16px;">切换到纯译文模式后，列表与表格中的原文会自动隐藏而不破坏嵌套结构，让你像阅读母语文章一样流畅扫读长篇资料。</p>
      <h2 style="margin-top:28px;">${zh ? '按需单句快译：不必翻译整页' : 'On-Demand Sentence Translation Without Translating the Whole Page'}</h2>
      <p class="src-p">For readers who prefer reading in the original language, <span class="hover-highlight">pressing Alt+Shift+L translates only the exact sentence under your cursor or selection</span> and places a clean inline note right below the paragraph.</p>
      <div class="partial-group">
        <div class="partial-badge">${zh ? '快捷悬停翻译 · Alt+Shift+L' : 'HOVER TRANSLATION · ALT+SHIFT+L'}</div>
        <div>按下 Alt+Shift+L 即可仅翻译光标所在或划选的单个句子，并在段落下方呈现清爽的行内译注。</div>
      </div>
      <p class="src-p">When you finish reading the note, you can keep moving without opening a modal or losing your scroll position—ideal for technical glossaries, API references, and academic abstracts.</p>
    </div>
    ${pill(locale, 'translation-only')}
  `, false)

  // 4. Light page with Popup open
  const s4 = wrapHtml(`
    ${topbar('blog.systems.example', '/posts/local-first-extensions', 'LingoFlow', true)}
    <div class="page-shell" style="opacity: 0.72;">
      <div class="eyebrow">${zh ? '快捷弹窗控制 · 一键切换与排除' : 'POPUP CONTROLS · ONE-CLICK TRANSLATION & SITE EXCLUSION'}</div>
      <h1>Local-First Browser Extensions</h1>
      <div class="lf-trans lf-trans-h1">本地优先的浏览器扩展设计</div>
      <p class="src-p">Great browser utilities respect user boundaries: they run only when invited, keep preferences and caches on the device, and never require an account wall.</p>
      <div class="lf-trans">优秀的浏览器工具尊重用户边界：仅在主动触发时运行，将设置与缓存留在本地设备，从不设置账号门槛。</div>
      <h2>Direct Provider Connections</h2>
      <div class="lf-trans lf-trans-h2">直连所选翻译服务</div>
      <p class="src-p">Whether you rely on Google Translate Free or bring your own OpenAI-compatible model, requests travel directly from Chrome to the endpoint you configured.</p>
      <div class="lf-trans">无论使用免费的 Google 翻译，还是自带 OpenAI 兼容大模型，请求均由浏览器直连你配置的接口。</div>
    </div>
    <div class="popup-card">
      <div class="popup-header">
        <div class="popup-title">
          <div class="brand-badge" style="width:24px;height:24px;border-radius:6px;">${ICON_SVG_INLINE}</div>
          <span>LingoFlow</span>
        </div>
        <span class="status-chip">${zh ? '已翻译 · 18/18' : 'Translated · 18/18'}</span>
      </div>
      <div>
        <span class="field-label">${zh ? '目标语言' : 'Target language'}</span>
        <div class="select-box"><span>${zh ? '简体中文 (zh-Hans)' : 'Simplified Chinese (zh-Hans)'}</span><span style="opacity:0.5;">▾</span></div>
      </div>
      <div class="primary-btn">${zh ? '重新翻译为简体中文' : 'Translate again to Chinese'}</div>
      <div>
        <span class="field-label">${zh ? '显示模式' : 'Display mode'}</span>
        <div class="seg-control">
          <div class="seg-item active">${zh ? '双语' : 'Bilingual'}</div>
          <div class="seg-item">${zh ? '译文' : 'Translated'}</div>
          <div class="seg-item">${zh ? '原文' : 'Original'}</div>
        </div>
      </div>
      <div class="toggle-row">
        <span>${zh ? '动态内容翻译（无限滚动）' : 'Dynamic content translation'}</span>
        <div class="toggle"></div>
      </div>
      <div class="popup-footer">
        <span>${zh ? '排除此网站' : 'Exclude this site'}</span>
        <span>${zh ? '清除本页缓存' : 'Clear site cache'}</span>
        <span style="color:var(--accent);font-weight:600;">${zh ? '设置' : 'Options'}</span>
      </div>
    </div>
    ${pill(locale, 'bilingual')}
  `, false)

  // 5. Light Options / Settings page
  const s5 = wrapHtml(`
    ${topbar('LingoFlow', zh ? '/ 扩展设置' : '/ Extension Options', zh ? '本地已保存' : 'Saved locally')}
    <div class="options-shell">
      <div class="options-nav">
        <div class="nav-item active">${zh ? '翻译服务与模型' : 'Providers & Models'}</div>
        <div class="nav-item">${zh ? '语言与显示模式' : 'Languages & Display'}</div>
        <div class="nav-item">${zh ? '快捷翻译与按键' : 'Shortcuts & Hover'}</div>
        <div class="nav-item">${zh ? '排除域名与缓存' : 'Exclusions & Cache'}</div>
      </div>
      <div class="options-main">
        <div class="eyebrow">${zh ? '本地优先配置 · 无开发者后端' : 'LOCAL-FIRST CONFIGURATION · ZERO BACKEND'}</div>
        <h1 style="font-size:26px;margin-bottom:6px;">${zh ? '选择你的翻译引擎' : 'Choose Your Translation Provider'}</h1>
        <p style="font-size:14px;color:var(--muted);">${zh ? '内置开箱即用的免费引擎，也支持自带 OpenAI 兼容大模型或自托管接口。所有密钥仅保存在本机。' : 'Works out of the box with Google Translate Free, or bring your own OpenAI-compatible LLM or self-hosted endpoint. API keys stay on your device.'}</p>

        <div class="provider-grid">
          <div class="provider-card selected">
            <div class="provider-name">Google Translate Free</div>
            <div class="provider-desc">${zh ? '无需 API Key，即装即用，适合日常网页快速双语阅读。' : 'Zero-setup free engine ready immediately for everyday web reading.'}</div>
            <span class="provider-tag">${zh ? '默认启用' : 'Active'}</span>
          </div>
          <div class="provider-card">
            <div class="provider-name">OpenAI / Compatible LLM</div>
            <div class="provider-desc">${zh ? '支持自定义 Base URL 与模型名称，提供更自然的长文语境译文。' : 'Custom Base URL and model name for context-aware literary and technical translation.'}</div>
            <span class="provider-tag" style="background:var(--surface);color:var(--muted);">BYOK</span>
          </div>
          <div class="provider-card">
            <div class="provider-name">Microsoft Translator</div>
            <div class="provider-desc">${zh ? '稳定高速的企业级神经机器翻译，支持区域端点配置。' : 'Fast neural machine translation with regional endpoint support.'}</div>
            <span class="provider-tag" style="background:var(--surface);color:var(--muted);">API Key</span>
          </div>
        </div>

        <div class="settings-card">
          <div>
            <span class="field-label">${zh ? '默认目标语言' : 'Default target language'}</span>
            <div class="setting-input">${zh ? '简体中文 (zh-Hans)' : 'Simplified Chinese (zh-Hans)'}</div>
          </div>
          <div>
            <span class="field-label">${zh ? '悬停句段快捷键' : 'Hover sentence shortcut'}</span>
            <div class="setting-input">Alt + Shift + L</div>
          </div>
          <div>
            <span class="field-label">${zh ? '最大并发批次数' : 'Translation concurrency'}</span>
            <div class="setting-input">${zh ? '4 并发 · 视口优先懒加载' : '4 concurrent · Viewport-first lazy IO'}</div>
          </div>
          <div>
            <span class="field-label">${zh ? '本地译文缓存（L1 + IndexedDB）' : 'Local translation cache (L1 + IndexedDB)'}</span>
            <div class="setting-input">${zh ? '已开启 · 零账号本地存储' : 'Enabled · On-device storage only'}</div>
          </div>
        </div>
      </div>
    </div>
  `, false)

  return [
    ['01-bilingual-reading.png', s1],
    ['02-dark-mode-reading.png', s2],
    ['03-translation-only-and-hover.png', s3],
    ['04-popup-controls.png', s4],
    ['05-provider-settings.png', s5],
  ]
}

// Text-free 440x280 promo tile matching quire-markdown-reader's warm paper + card + terracotta badge aesthetic
function buildPromoHtml() {
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<style>
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body {
  width: 440px;
  height: 280px;
  overflow: hidden;
  background: radial-gradient(circle at 82% 28%, #f3e5db 0%, #f4f1ea 52%, #eeeae1 100%);
  display: flex;
  align-items: center;
  justify-content: center;
}
.stage {
  position: relative;
  width: 280px;
  height: 196px;
}
.doc-card {
  position: absolute;
  left: 16px;
  top: 12px;
  width: 214px;
  height: 158px;
  border-radius: 18px;
  background: #fdfcf9;
  box-shadow: 0 14px 32px rgba(72, 52, 38, 0.09);
  transform: rotate(-4.5deg);
  padding: 24px 22px;
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.line {
  height: 8px;
  border-radius: 999px;
  background: #e5ddd3;
}
.line.head {
  width: 48%;
  background: #c05a2e;
}
.line.src {
  width: 86%;
  background: #d8cfc4;
}
.line.trans-wrap {
  height: 10px;
  display: flex;
  align-items: center;
  gap: 8px;
  background: transparent;
}
.trans-bar {
  width: 3px;
  height: 12px;
  border-radius: 999px;
  background: rgba(192, 90, 46, 0.55);
}
.trans-line {
  height: 8px;
  border-radius: 999px;
  background: #ece5dc;
}
.badge {
  position: absolute;
  right: 12px;
  bottom: 10px;
  width: 98px;
  height: 98px;
  border-radius: 24px;
  background: linear-gradient(145deg, #cb6437 0%, #b45026 100%);
  box-shadow: 0 14px 28px rgba(180, 80, 38, 0.30);
  display: flex;
  align-items: center;
  justify-content: center;
}
</style>
</head>
<body>
  <div class="stage">
    <div class="doc-card">
      <div class="line head"></div>
      <div class="line src"></div>
      <div class="line trans-wrap"><span class="trans-bar"></span><span class="trans-line" style="width:72%;"></span></div>
      <div class="line src" style="width:76%;"></div>
      <div class="line trans-wrap"><span class="trans-bar"></span><span class="trans-line" style="width:60%;"></span></div>
    </div>
    <div class="badge">
      <svg width="58" height="58" viewBox="0 0 128 128" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M24 30h34M24 48h25M24 66h34" stroke="#ffffff" stroke-width="9" stroke-linecap="square"/>
        <path d="M70 66h34M70 84h24M70 102h34" stroke="rgba(255,255,255,0.62)" stroke-width="9" stroke-linecap="square"/>
        <path d="M30 92c19-1 30-10 35-25 5-14 17-22 35-24" stroke="#ffffff" stroke-width="10" stroke-linecap="square"/>
        <path d="M88 31l17 12-17 12" stroke="#ffffff" stroke-width="9" stroke-linecap="square" stroke-linejoin="miter"/>
      </svg>
    </div>
  </div>
</body>
</html>`
}

async function renderToRgbPng(browser, html, outPath, width, height, tmpDir, name) {
  const rawPng = join(tmpDir, `${name}-raw.png`)
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 })
  try {
    await page.setContent(html, { waitUntil: 'load' })
    await page.screenshot({ path: rawPng, type: 'png' })
  } finally {
    await page.close()
  }

  // Convert to non-interlaced 24-bit RGB PNG (colorType 2, zero alpha)
  execFileSync(
    'python3',
    [
      '-c',
      `from PIL import Image; im = Image.open(${JSON.stringify(rawPng)}).convert('RGB'); assert im.size == (${width}, ${height}), f'Unexpected size {im.size}'; im.save(${JSON.stringify(outPath)}, format='PNG', optimize=True)`,
    ],
    { stdio: 'inherit' },
  )
}

const tmpDir = mkdtempSync(join(tmpdir(), 'lingoflow-store-'))
const browser = await chromium.launch({
  ...(CHROME_BIN ? { executablePath: CHROME_BIN } : {}),
  args: ['--no-sandbox', '--disable-dev-shm-usage'],
})
try {
  // 1. Promo tile (440x280)
  await renderToRgbPng(
    browser,
    buildPromoHtml(),
    resolve('store/assets/promo-small.png'),
    440,
    280,
    tmpDir,
    'promo-small',
  )

  // 2. 10 localized screenshots (1280x800)
  for (const locale of ['global', 'zh-CN']) {
    for (const [filename, html] of buildScreens(locale)) {
      const outPath = resolve('store/assets/screenshots', locale, filename)
      await renderToRgbPng(browser, html, outPath, 1280, 800, tmpDir, `${locale}-${filename}`)
    }
  }
  console.log('Generated promo-small.png and 10 localized 1280x800 RGB PNG screenshots.')
} finally {
  await browser.close()
  rmSync(tmpDir, { recursive: true, force: true })
}
