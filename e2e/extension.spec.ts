import { chromium, expect, test, type Page } from '@playwright/test'
import { createServer } from 'node:http'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

const builtExtensionPath = path.resolve(
  process.env.PLAYWRIGHT_EXTENSION_DIR ?? 'apps/extension/output/chrome-mv3',
)
const undefinedError = /Cannot read properties of undefined/

test('installed extension renders popup and streamlined 3-section options cleanly', async () => {
  const extension = await launchExtension()

  try {
    const popup = await extension.context.newPage()
    const popupErrors = collectRuntimeErrors(popup)
    await popup.goto(extension.url('popup.html'))

    await expect(popup).toHaveTitle('LingoFlow')
    await expect(popup.getByRole('heading', { name: 'LingoFlow' })).toBeVisible()
    await expect(popup.getByText('Ready to translate')).toBeVisible()
    await expect(popup.getByLabel('Target language')).toHaveValue('zh-Hans')
    await expect(popup.getByRole('button', { name: 'Translate to Simplified Chinese' })).toBeVisible()
    expect(popupErrors()).toEqual([])

    const options = await extension.context.newPage()
    const optionsErrors = collectRuntimeErrors(options)
    await options.goto(extension.url('options.html'))

    await expect(options).toHaveTitle('LingoFlow Settings')
    await expect(options.getByRole('heading', { name: 'General' })).toBeVisible()
    await options.getByLabel('Target language').selectOption('zh-Hant')
    await options.getByRole('button', { name: 'Save settings' }).click()
    await expect(options.getByText('Settings saved')).toBeVisible()

    await options.getByRole('button', { name: 'Translation service' }).click()
    await expect(options.getByLabel('Default provider')).toHaveValue('google-free-translate')
    await options.getByLabel('Default provider').selectOption('openai-compatible')
    await options.getByRole('button', { name: 'Test connection' }).click()
    await expect(options.getByText('Complete the selected provider configuration before testing.')).toBeVisible()

    await options.getByRole('button', { name: 'Local data' }).click()
    await options.getByLabel('Excluded sites').fill('example.com')
    await options.getByRole('button', { name: 'Add' }).click()
    await expect(options.getByText('example.com')).toBeVisible()
    await options.getByRole('button', { name: 'Save settings' }).click()
    await expect(options.getByText('Settings saved')).toBeVisible()

    expect(optionsErrors()).toEqual([])
  } finally {
    await extension.close()
  }
})

test('installed extension completes mock-provider translation, floating pill mode switch, cache reuse, and clear', async () => {
  const articleServer = await startArticleServer()
  const extension = await launchExtension({ allowLocalhost: true })

  try {
    await configureProvider(extension, articleServer.successProviderBaseUrl, {
      targetLang: 'ja',
      cacheEnabled: true,
    })

    const article = await extension.context.newPage()
    const articleErrors = collectRuntimeErrors(article)
    await article.goto(articleServer.url)
    await expect(article.getByRole('heading', { name: 'A field guide to quiet reading' })).toBeVisible()

    const popup = await extension.context.newPage()
    await popup.goto(extension.url('popup.html'))
    await article.bringToFront()

    const popupClosed = popup.waitForEvent('close')
    await popup.getByRole('button', { name: 'Translate to Japanese' }).click()
    await popupClosed

    await expect(article.locator('[data-lingoflow-translation]')).toHaveCount(3)
    expect(articleServer.providerRequestCount()).toBe(1)

    // Floating mode pill appears and switches to translation-only mode
    const pillHost = article.locator('[data-lingoflow-floating-pill="true"]')
    await expect(pillHost).toBeVisible()
    await pillHost.locator('button[data-mode="translation-only"]').click()
    await expect(article.locator('article h1')).toBeHidden()
    await pillHost.locator('button[data-mode="bilingual"]').click()
    await expect(article.locator('article h1')).toBeVisible()

    // Re-translating uses local cache without extra provider calls
    const completedPopup = await extension.context.newPage()
    await completedPopup.goto(extension.url('popup.html'))
    await article.bringToFront()
    await expect(completedPopup.locator('.status')).toHaveText('Translation complete')

    const secondClosed = completedPopup.waitForEvent('close')
    await completedPopup.getByRole('button', { name: 'Translate again in Japanese' }).click()
    await secondClosed

    await expect.poll(async () => {
      const response = await extension.worker.evaluate(async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true })
        if (!tab?.id) return null
        return chrome.tabs.sendMessage(tab.id, { type: 'page/status' })
      })
      return response?.ok ? `${response.data.status}:${response.data.cacheHits}` : 'pending'
    }, { timeout: 8_000 }).toBe('done:3')
    expect(articleServer.providerRequestCount()).toBe(1)

    // Clear removes translations and floating pill
    const clearPopup = await extension.context.newPage()
    await clearPopup.goto(extension.url('popup.html'))
    await article.bringToFront()
    await clearPopup.getByRole('button', { name: 'Clear translation' }).click()
    await expect(article.locator('[data-lingoflow-translation]')).toHaveCount(0)
    await expect(pillHost).toHaveCount(0)
    expect(articleErrors()).toEqual([])
  } finally {
    await extension.close()
    await articleServer.close()
  }
})

test('installed extension creates and persists a custom OpenAI-compatible provider', async () => {
  const extension = await launchExtension({ allowLocalhost: true })

  try {
    const options = await extension.context.newPage()
    await options.goto(extension.url('options.html'))
    await options.getByRole('button', { name: 'Translation service' }).click()
    await options.getByRole('button', { name: 'Add provider' }).click()
    await options.getByRole('button', { name: 'Custom OpenAI-compatible' }).click()

    const customProviderForm = options.locator('.custom-provider-form')
    await customProviderForm.getByLabel('Name').fill('Local LLM')
    await customProviderForm.getByLabel('Base URL').fill('http://127.0.0.1:11434/v1')
    await customProviderForm.getByLabel('Model').fill('qwen3')
    await customProviderForm.getByRole('button', { name: 'Add provider' }).click()

    await options.getByRole('button', { name: 'Save settings' }).click()
    await expect(options.getByText('Settings saved')).toBeVisible()
    await options.reload()
    await options.getByRole('button', { name: 'Translation service' }).click()

    await expect(options.getByLabel('Default provider').locator('option:checked')).toHaveText('Local LLM')
  } finally {
    await extension.close()
  }
})

async function configureProvider(
  extension: Awaited<ReturnType<typeof launchExtension>>,
  providerBaseUrl: string,
  extra: Record<string, unknown> = {},
) {
  const setup = await extension.context.newPage()
  await setup.goto(extension.url('options.html'))
  const saveResponse = await setup.evaluate(async ({ baseUrl, overrides }) => {
    const current = await chrome.runtime.sendMessage({ type: 'settings/get' })
    if (!current?.ok) return current
    return chrome.runtime.sendMessage({
      type: 'settings/save',
      payload: {
        settings: {
          ...current.data,
          defaultProviderId: 'openai-compatible',
          fallbackProviderId: '',
          ...overrides,
          providers: {
            ...current.data.providers,
            'openai-compatible': {
              ...current.data.providers['openai-compatible'],
              values: { baseUrl, apiKey: 'test-only-key', model: 'test-model' },
            },
          },
        },
      },
    })
  }, { baseUrl: providerBaseUrl, overrides: extra })
  expect(saveResponse).toMatchObject({ ok: true })
  await setup.close()
}

async function launchExtension(options: { allowLocalhost?: boolean } = {}) {
  const extensionDir = options.allowLocalhost ? prepareTestExtensionDir() : builtExtensionPath
  const userDataDir = await mkdtemp(path.join(os.tmpdir(), 'lingoflow-e2e-'))
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: process.env.PLAYWRIGHT_EXTENSION_CHANNEL ?? 'chromium',
    headless: true,
    args: [
      `--disable-extensions-except=${extensionDir}`,
      `--load-extension=${extensionDir}`,
    ],
  })

  let [worker] = context.serviceWorkers()
  if (!worker) worker = await context.waitForEvent('serviceworker')
  const extensionId = new URL(worker.url()).host

  return {
    context,
    worker,
    url: (file: string) => `chrome-extension://${extensionId}/${file}`,
    close: async () => {
      await context.close()
      await rm(userDataDir, { recursive: true, force: true })
      if (extensionDir !== builtExtensionPath) {
        rmSync(extensionDir, { recursive: true, force: true })
      }
    },
  }
}

function prepareTestExtensionDir(): string {
  const extensionDir = mkdtempSync(path.join(os.tmpdir(), 'lingoflow-ext-'))
  cpSync(builtExtensionPath, extensionDir, { recursive: true })
  const manifestPath = path.join(extensionDir, 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  manifest.host_permissions.push('http://127.0.0.1:*/*')
  manifest.host_permissions = [...new Set(manifest.host_permissions)]
  writeFileSync(manifestPath, JSON.stringify(manifest, null, 2))
  return extensionDir
}

async function startArticleServer() {
  let requestCount = 0
  const server = createServer(async (request, response) => {
    const reqUrl = new URL(request.url ?? '/', 'http://127.0.0.1')
    if (request.method === 'POST' && reqUrl.pathname === '/success/v1/chat/completions') {
      requestCount += 1
      const chunks: Uint8Array[] = []
      for await (const chunk of request) chunks.push(chunk)
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      const prompt = JSON.parse(body.messages?.[1]?.content ?? '{}')
      const texts: string[] = Array.isArray(prompt.texts) ? prompt.texts.map(String) : []
      response.writeHead(200, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({
        choices: [{ message: { content: JSON.stringify(texts.map(t => `訳: ${t}`)) } }],
      }))
      return
    }

    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    response.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Quiet Reading</title></head>
  <body>
    <article>
      <h1>A field guide to quiet reading</h1>
      <p>Good translation tools stay out of the way until you need them on a dense technical page.</p>
      <p>Keeping source paragraphs and translated lines side by side makes cross-checking effortless.</p>
    </article>
  </body>
</html>`)
  })

  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Server failed to start')
  const origin = `http://127.0.0.1:${address.port}`

  return {
    url: `${origin}/article`,
    successProviderBaseUrl: `${origin}/success/v1`,
    providerRequestCount: () => requestCount,
    close: () => new Promise<void>(resolve => {
      server.closeAllConnections()
      server.close(() => resolve())
    }),
  }
}

function collectRuntimeErrors(page: Page) {
  const errors: string[] = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && undefinedError.test(message.text())) {
      errors.push(message.text())
    }
  })
  return () => errors
}
