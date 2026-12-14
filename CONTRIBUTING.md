# Contributing to LingoFlow

## Prerequisites

- **Node.js** >= 22
- **pnpm** (version managed by `packageManager` field in `package.json`)
- **Chrome** or **Edge** browser (for loading the unpacked extension)

## Setup

```bash
git clone https://github.com/hengistchan/lingo-flow.git
cd lingo-flow
pnpm install
```

## Development

```bash
pnpm dev              # Start dev server with hot reload
pnpm build            # Production build
pnpm test             # Run unit tests (Vitest)
pnpm test:e2e         # Build + run E2E tests (Playwright)
pnpm typecheck        # Type check all packages
pnpm lint             # Alias for typecheck
pnpm package          # Build + package as distributable ZIP
```

## Loading the Extension Locally

1. Run `pnpm build`.
2. Open `chrome://extensions`.
3. Enable **Developer mode**.
4. Click **Load unpacked** and select `apps/extension/output/chrome-mv3`.
5. The LingoFlow icon appears in the toolbar.

## Project Structure

```
apps/extension/            Chrome/Edge MV3 extension (WXT + Vue 3)
  entrypoints/
    background.ts          Background service worker
    lingoflow-content.ts   Content script entrypoint
    popup/                 Popup UI
    options/               Streamlined 3-section Options UI
  src/
    core/                  Consolidated v2 core modules
      types.ts             Shared TypeScript types
      shared/              i18n, language catalog, inline tokens, utilities
      settings.ts          Settings schema, v7 migration, domain exclusions
      site-rules.ts        Lightweight built-in static site hints
      cache.ts             IndexedDB translation cache (Dexie, LRU)
      providers.ts         Google Free, OpenAI-compatible, Azure providers
      scheduler.ts         Batch scheduling, retry, binary-split degradation
      dom/                 Content-root scoring, filters, Shadow DOM extraction
      renderer/            DOM insertion strategies, display modes, floating pill
      runtime/             PageTranslationController & HoverTranslationController
    ui/                    Shared Vue UI components
  assets/                  Extension icons
  wxt.config.ts            WXT build configuration
e2e/                       Playwright E2E tests
scripts/                   Release packaging & verification scripts
docs/                      Architecture, specs, and reference docs
```

## Running Tests

### Unit tests

```bash
pnpm test
```

Unit tests use Vitest and run across `apps/extension/src/`, `apps/extension/entrypoints/`, and `scripts/`. Tests cover settings migration, DOM collection, renderer, scheduler, providers, runtime controller, and release packaging.

### E2E tests

```bash
pnpm test:e2e
```

E2E tests use Playwright with a real Chromium instance that loads the built extension. Tests cover popup rendering, options page, translation flow, display modes, provider configuration, and site-specific behavior.

### Fixture E2E

E2E tests use local HTML fixtures served by a test server. To run the fixture benchmark deterministically:

```bash
pnpm build && pnpm exec playwright test
```

## Adding a Provider Preset

Provider presets live in `apps/extension/src/core/providers.ts`. New providers must follow the local-first, BYOK principle: the user supplies their own API key (or local loopback endpoint), and the extension does not bundle or proxy credentials.

1. Implement `TranslationProvider` with `translateBatch()`.
2. Register the preset in `BUILT_IN_PRESETS` and `createProviderInstance()`.
3. Add unit tests in `apps/extension/src/core/providers.test.ts`.
4. Do not bypass local-first/BYOK principles: no bundled keys, no proxy services, no analytics.
