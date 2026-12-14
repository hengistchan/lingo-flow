# LingoFlow

A clean, local-first browser extension for inline bilingual web reading (Chrome & Edge MV3).

Current release target: `0.1.0-rc.1`

## What's Inside

- **Zero-config start**: Works out of the box with Google Translate Free, or connect any OpenAI-compatible API (OpenAI, DeepSeek, Qwen, Ollama, LM Studio) or Azure Translator.
- **Reading-first bilingual UX**:
  - Inline bilingual, translation-only, and original display modes.
  - Viewport-priority translation so visible paragraphs translate first.
  - Lightweight Shadow-DOM floating capsule in the bottom-right corner to switch display modes on the fly.
  - Pointer / selection sentence translation via keyboard shortcut (`Alt+Shift+L`).
  - Simple per-domain exclusion toggle directly from the popup.
- **Smart DOM & cache engine**:
  - Content-root discovery, nested list & table handling, and Shadow DOM support.
  - Inline code, `<kbd>`, links, URLs, and commit hashes protected via placeholder tokens (`⟦LF:n⟧`).
  - IndexedDB (Dexie) local translation cache with LRU eviction and per-site cache clearing.
  - Responsive `AbortController` session cancellation and failed-block-only retry.

## Architecture

Everything lives in a single, streamlined extension workspace (`apps/extension/`):

```
apps/extension/
├── entrypoints/
│   ├── background.ts          # Service worker: settings, cache, providers, session abort
│   ├── lingoflow-content.ts   # Content script: page & hover controllers
│   ├── popup/                 # Compact reading-first popup UI
│   └── options/               # 3-section settings (General, Translation service, Local data)
└── src/
    ├── core/
    │   ├── dom/               # Content-root discovery, filters, inline token protection
    │   ├── renderer/          # Insertion strategies, display modes, floating mode pill
    │   ├── runtime/           # Viewport-first page controller & hover sentence controller
    │   ├── shared/            # Languages, EN/ZH-Hans i18n, hashing, Chrome messaging
    │   ├── cache.ts           # Dexie IndexedDB cache + LRU eviction
    │   ├── providers.ts       # Google Free, OpenAI-compatible, Azure Translator
    │   ├── scheduler.ts       # Batching, concurrency, retry & binary-split degrade
    │   ├── settings.ts        # Versioned settings migration & domain exclusion
    │   ├── site-rules.ts      # Built-in rules for Wikipedia, GitHub & documentation sites
    │   └── types.ts           # Core domain & message types
    └── ui/                    # Shared Vue 3 components & design tokens
```

## Development

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build          # Builds Chrome MV3 to apps/extension/output/chrome-mv3
pnpm package        # Builds & verifies deterministic Chrome + Edge MV3 ZIPs
```

## License

MIT
