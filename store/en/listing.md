# LingoFlow — Inline Page Translator

## Short description

Read foreign web pages inline in bilingual or translated-only mode with local-first provider controls and zero tracking.

## Single purpose

LingoFlow translates readable text on the active webpage inline—supporting bilingual comparison, translated-only reading, and sentence-level hover translation—using the translation provider configured by the user.

## Data handling disclosure

LingoFlow processes webpage text only after you explicitly trigger page translation or hover translation (`Alt+Shift+L`). Extracted text segments are sent directly from your browser to the translation provider you select (Google Translate Free, Microsoft Translator, OpenAI, or a custom OpenAI-compatible endpoint). Settings, excluded domains, user-supplied API keys, and translation caches remain on your device in `chrome.storage.local` and local IndexedDB. LingoFlow has no developer backend, account, analytics, advertising, tracking, or sale of user data. See the linked privacy policy for retention and deletion details.

## Full description

Read foreign articles, documentation, and essays without leaving the page or breaking the layout.

LingoFlow has one clear purpose: translate readable web content inline so you can compare the original and translation side by side, or switch cleanly to translated-only reading. It is built for technical documentation, long-form articles, research papers, and daily web reading—without accounts, subscriptions, or hidden tracking.

Key features:

- Bilingual, Translated-only, and Original display modes with instant switching from a quiet Shadow DOM floating pill
- Viewport-first lazy translation so what you are reading translates first while offscreen paragraphs load smoothly as you scroll
- Sentence-level hover or selection translation via `Alt+Shift+L` without translating the entire page
- Preserves inline code (`code`, `kbd`), links, URLs, lists, tables, and page layout without breaking formatting
- Skips navigation chrome, forms, inputs, icon fonts, and `notranslate` blocks automatically
- Local-first provider controls: works out of the box with Google Translate Free, or connect your own OpenAI-compatible LLM, Microsoft Translator, or custom self-hosted endpoint
- Two-tier local cache (in-page memory LRU + IndexedDB) for instant repeat visits and lower API usage
- Dynamic translation option for infinite-scroll and single-page apps, plus one-click per-domain exclusion

Why install LingoFlow?

Many translation extensions inject heavy overlays, bundle site-specific bloat, or route your reading through third-party accounts and telemetry. LingoFlow stays lightweight, universal, and local-first: your settings, API keys, and translation cache stay on your device, and requests go straight to the provider you choose.

LingoFlow is open source. It has no account, analytics, ads, tracking, or developer backend.

## Permission disclosure

- Active tab and scripting: extract readable text blocks and render inline translations only after an explicit user action.
- Storage: save language preferences, display mode, excluded domains, and provider configurations locally on your device.
- Built-in provider host access (`translate.googleapis.com`, `api.cognitive.microsofttranslator.com`, `api.openai.com`): send translation requests directly to the provider you select.
- Optional website access (`http://*/*`, `https://*/*`): requested at runtime only for the specific origin of a custom translation endpoint you configure in Options.
