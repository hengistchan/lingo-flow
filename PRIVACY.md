# LingoFlow privacy policy

Effective date: 2026-12-14

LingoFlow is a local-first inline webpage translator for Chrome and Edge. It does not operate a developer backend service and does not send user data to the developer, sell it, or share it for advertising or unrelated purposes. LingoFlow processes webpage text only after an explicit user translation action and only to provide its inline translation features.

## Data LingoFlow handles

- **Visible webpage text:** When you explicitly trigger page translation or sentence-level hover translation (`Alt+Shift+L`), LingoFlow extracts readable text blocks from the active tab—excluding scripts, inputs, form fields, code blocks, and protected UI elements—and sends only those text segments directly to the translation provider you have configured.
- **Translation provider requests:** Requests go directly from your browser to the provider endpoint you selected (such as Google Translate Free, Microsoft Translator, OpenAI, or a custom OpenAI-compatible endpoint you entered). That provider receives the text segments to translate along with standard HTTP request metadata (such as your IP address and, if configured, your own API key). LingoFlow does not proxy requests through any developer server.
- **On-device settings and credentials:** Language preferences, display mode, excluded domains, provider configurations, and any user-supplied API keys are stored locally in `chrome.storage.local` on your device. They are never synced to or read by the developer.
- **On-device translation cache:** Translated segments and normalized text hashes are cached locally in your browser's IndexedDB (L2) and in-page memory (L1) so repeat visits and mode switches stay fast and avoid redundant provider calls. You can clear the cache for the current site or all sites at any time from the popup or options page.

LingoFlow has no accounts, analytics, telemetry, advertising, tracking pixels, or developer-operated data store. No human associated with LingoFlow can access your browsing activity, page content, or API keys through the extension.

## Permissions

- `activeTab` and `scripting`: read readable text blocks and inject inline translations into the current tab only after an explicit user action (toolbar click or keyboard shortcut).
- `storage`: save translation preferences, excluded domains, and provider configurations locally in `chrome.storage.local`.
- Built-in provider host permissions (`translate.googleapis.com`, `api.cognitive.microsofttranslator.com`, `api.openai.com`): send translation requests directly to the built-in providers you choose.
- Optional `http://*/*` and `https://*/*` host permissions: requested at runtime only for the specific origin of a custom translation endpoint you configure in Options.

## Retention and deletion

Preferences, excluded domains, and provider credentials remain in `chrome.storage.local` until you edit them, reset settings, clear extension data, or uninstall LingoFlow. Cached translations remain in local IndexedDB until you click **Clear site cache** in the popup, **Clear all cache** in Options, or uninstall the extension. Optional custom-endpoint host permissions can be revoked at any time from Chrome's extension details page.

## Limited Use

LingoFlow's use of information received through browser APIs is limited to providing its user-facing inline webpage translation features. LingoFlow does not transfer that information except as necessary to send user-initiated translation requests directly to the user's chosen translation provider, comply with law, or protect security; it does not use data for advertising, credit decisions, or unrelated purposes. This use complies with the Chrome Web Store User Data Policy, including the Limited Use requirements.

## Changes and contact

Material changes will be documented in this file and the project changelog. Privacy questions can be opened as a public repository discussion when they contain no sensitive information; suspected vulnerabilities must follow [SECURITY.md](SECURITY.md).
