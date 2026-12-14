# Source code review

LingoFlow uses no private packages, remote code, or required environment variables to build. All UI components, DOM extraction, rendering, caching, and provider adapters are compiled locally into the extension bundle.

## Requirements

- Node.js 22 or newer
- pnpm 10 (`corepack enable` or `npm install -g pnpm@10`)

## Reproduce the Chrome and Edge packages

From the root of the repository or source archive:

```bash
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
pnpm package
```

The unpacked and packaged outputs are written to `apps/extension/output/`:

- `apps/extension/output/chrome-mv3/` and `lingoflow-<version>-chrome-mv3.zip`
- `apps/extension/output/edge-mv3/` and `lingoflow-<version>-edge-mv3.zip`

`pnpm package` also runs `scripts/verify-release.mjs` to validate the generated manifest, bundle integrity, and SHA-256 checksums. The build does not download or inject runtime code from any CDN.
