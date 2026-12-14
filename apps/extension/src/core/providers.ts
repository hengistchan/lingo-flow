import { isProviderConfigured, restoreInlineTokens } from './shared'
import type {
  ProviderConfig,
  ProviderConnectionMessageCode,
  ProviderConnectionResult,
  ProviderPreset,
  TranslationError,
  TranslationResult,
  TranslationTask,
} from './types'

export const GOOGLE_FREE_TRANSLATE_ENDPOINT =
  'https://translate.googleapis.com/translate_a/single'

export const BUILT_IN_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'google-free-translate',
    name: 'Google Translate Free',
    fields: [],
  },
  {
    id: 'openai-compatible',
    name: 'OpenAI-compatible',
    allowCustom: true,
    fields: [
      {
        key: 'baseUrl',
        label: 'Base URL',
        type: 'url',
        required: true,
        placeholder: 'https://api.openai.com/v1',
        defaultValue: 'https://api.openai.com/v1',
      },
      {
        key: 'apiKey',
        label: 'API Key',
        type: 'password',
        required: true,
        placeholder: 'sk-...',
      },
      {
        key: 'model',
        label: 'Model',
        type: 'text',
        required: true,
        placeholder: 'gpt-4o-mini',
        defaultValue: 'gpt-4o-mini',
      },
    ],
  },
  {
    id: 'azure-translator',
    name: 'Azure Translator',
    fields: [
      {
        key: 'endpoint',
        label: 'Endpoint',
        type: 'url',
        required: true,
        placeholder: 'https://api.cognitive.microsofttranslator.com',
        defaultValue: 'https://api.cognitive.microsofttranslator.com',
      },
      {
        key: 'key',
        label: 'API Key',
        type: 'password',
        required: true,
        placeholder: 'Azure subscription key',
      },
      {
        key: 'region',
        label: 'Region',
        type: 'text',
        required: true,
        placeholder: 'eastasia',
      },
    ],
  },
]

export interface TranslationProvider {
  readonly id: string
  translateBatch(
    tasks: TranslationTask[],
    options?: { signal?: AbortSignal },
  ): Promise<TranslationResult[]>
}

export class GoogleFreeTranslateProvider implements TranslationProvider {
  readonly id: string

  constructor(private readonly config: ProviderConfig) {
    this.id = config.id
  }

  async translateBatch(
    tasks: TranslationTask[],
    options?: { signal?: AbortSignal },
  ): Promise<TranslationResult[]> {
    const results: TranslationResult[] = []
    for (const task of tasks) {
      if (options?.signal?.aborted) {
        results.push(failedResult(task, this.id, abortError()))
        continue
      }
      results.push(await this.translateOne(task, options?.signal))
    }
    return results
  }

  private async translateOne(
    task: TranslationTask,
    signal?: AbortSignal,
  ): Promise<TranslationResult> {
    const url = new URL(GOOGLE_FREE_TRANSLATE_ENDPOINT)
    url.searchParams.set('client', 'gtx')
    url.searchParams.set('sl', mapGoogleLanguage(task.sourceLang))
    url.searchParams.set('tl', mapGoogleLanguage(task.targetLang))
    url.searchParams.set('dt', 't')

    const usePost = task.requestText.length > 1500
    if (!usePost) {
      url.searchParams.set('q', task.requestText)
    }

    const requestSignal = createTimeoutSignal(signal)
    try {
      const response = await fetch(
        url.toString(),
        usePost
          ? {
              method: 'POST',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
              body: new URLSearchParams({ q: task.requestText }).toString(),
              signal: requestSignal,
            }
          : { signal: requestSignal },
      )
      if (!response.ok) {
        return failedResult(task, this.id, httpError(response.status, 'Google Translate Free'))
      }
      const data = await response.json() as unknown
      if (!Array.isArray(data) || !Array.isArray(data[0])) {
        return failedResult(task, this.id, {
          code: 'invalid_response',
          message: 'Unexpected response from Google Translate Free.',
          retryable: true,
        })
      }

      const translated = (data[0] as unknown[])
        .map(segment => (Array.isArray(segment) && typeof segment[0] === 'string' ? segment[0] : ''))
        .join('')
        .trim()

      if (!translated && task.requestText.trim().length > 0) {
        return failedResult(task, this.id, {
          code: 'invalid_response',
          message: 'Google Translate Free returned an empty translation.',
          retryable: true,
        })
      }

      const detectedSourceLang = typeof data[2] === 'string' ? data[2] : undefined
      return {
        taskId: task.id,
        blockId: task.blockId,
        status: 'success',
        translatedText: restoreInlineTokens(translated, task.inlineTokens),
        detectedSourceLang,
        providerId: this.id,
        fromCache: false,
      }
    } catch (error) {
      return failedResult(task, this.id, normalizeCaughtError(error))
    }
  }
}

export class OpenAICompatibleProvider implements TranslationProvider {
  readonly id: string

  constructor(private readonly config: ProviderConfig) {
    this.id = config.id
  }

  async translateBatch(
    tasks: TranslationTask[],
    options?: { signal?: AbortSignal },
  ): Promise<TranslationResult[]> {
    if (tasks.length === 0) return []
    if (!isProviderConfigured(this.config)) {
      return tasks.map(task => failedResult(task, this.id, notConfiguredError()))
    }

    const baseUrl = this.config.values.baseUrl.replace(/\/+$/, '')
    const endpoint = `${baseUrl}/chat/completions`
    const model = this.config.values.model.trim()
    const apiKey = this.config.values.apiKey.trim()
    const sourceLang = tasks[0].sourceLang
    const targetLang = tasks[0].targetLang

    const payload: Record<string, unknown> = {
      model,
      temperature: 0.1,
      messages: [
        {
          role: 'system',
          content: [
            'You are a precise web page translator.',
            `Translate every item in the input JSON "texts" array from ${sourceLang} to ${targetLang}.`,
            'Return ONLY a valid JSON array of translated strings with the exact same length and order.',
            'Preserve placeholder tokens like ⟦LF:0⟧ verbatim without translating or removing them.',
          ].join(' '),
        },
        {
          role: 'user',
          content: JSON.stringify({
            sourceLang,
            targetLang,
            texts: tasks.map(task => task.requestText),
          }),
        },
      ],
    }

    const reasoningEffort = this.config.values.reasoningEffort?.trim()
    if (reasoningEffort && reasoningEffort !== 'auto') {
      payload.reasoning_effort = reasoningEffort
    }
    if (this.config.values.disableThinking === 'true') {
      payload.enable_thinking = false
    }

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    }
    if (apiKey) {
      headers.Authorization = `Bearer ${apiKey}`
    }

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
        signal: createTimeoutSignal(options?.signal),
      })

      if (!response.ok) {
        const err = httpError(response.status, this.config.name)
        return tasks.map(task => failedResult(task, this.id, err))
      }

      const data = await response.json() as {
        choices?: Array<{ message?: { content?: string } }>
      }
      const rawContent = data.choices?.[0]?.message?.content?.trim() ?? ''
      const parsed = parseTranslatedArray(rawContent, tasks.length)
      if (!parsed) {
        const err: TranslationError = {
          code: 'invalid_response',
          message: 'Model returned an invalid translation array.',
          retryable: true,
        }
        return tasks.map(task => failedResult(task, this.id, err))
      }

      return tasks.map((task, index) => ({
        taskId: task.id,
        blockId: task.blockId,
        status: 'success',
        translatedText: restoreInlineTokens(parsed[index], task.inlineTokens),
        providerId: this.id,
        fromCache: false,
      }))
    } catch (error) {
      const err = normalizeCaughtError(error)
      return tasks.map(task => failedResult(task, this.id, err))
    }
  }
}

export class AzureTranslatorProvider implements TranslationProvider {
  readonly id: string

  constructor(private readonly config: ProviderConfig) {
    this.id = config.id
  }

  async translateBatch(
    tasks: TranslationTask[],
    options?: { signal?: AbortSignal },
  ): Promise<TranslationResult[]> {
    if (tasks.length === 0) return []
    if (!isProviderConfigured(this.config)) {
      return tasks.map(task => failedResult(task, this.id, notConfiguredError()))
    }

    const endpoint = this.config.values.endpoint.replace(/\/+$/, '')
    const url = new URL(`${endpoint}/translate`)
    url.searchParams.set('api-version', '3.0')
    url.searchParams.set('to', tasks[0].targetLang)
    if (tasks[0].sourceLang && tasks[0].sourceLang !== 'auto') {
      url.searchParams.set('from', tasks[0].sourceLang)
    }

    try {
      const response = await fetch(url.toString(), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Ocp-Apim-Subscription-Key': this.config.values.key.trim(),
          'Ocp-Apim-Subscription-Region': this.config.values.region.trim(),
        },
        body: JSON.stringify(tasks.map(task => ({ Text: task.requestText }))),
        signal: createTimeoutSignal(options?.signal),
      })

      if (!response.ok) {
        const err = httpError(response.status, this.config.name)
        return tasks.map(task => failedResult(task, this.id, err))
      }

      const data = await response.json() as Array<{
        detectedLanguage?: { language?: string }
        translations?: Array<{ text?: string }>
      }>
      if (!Array.isArray(data) || data.length !== tasks.length) {
        const err: TranslationError = {
          code: 'invalid_response',
          message: 'Azure Translator returned an unexpected batch length.',
          retryable: true,
        }
        return tasks.map(task => failedResult(task, this.id, err))
      }

      return tasks.map((task, index) => {
        const translatedText = data[index]?.translations?.[0]?.text
        if (typeof translatedText !== 'string') {
          return failedResult(task, this.id, {
            code: 'invalid_response',
            message: 'Missing translated text in Azure response.',
            retryable: true,
          })
        }
        return {
          taskId: task.id,
          blockId: task.blockId,
          status: 'success',
          translatedText: restoreInlineTokens(translatedText, task.inlineTokens),
          detectedSourceLang: data[index]?.detectedLanguage?.language,
          providerId: this.id,
          fromCache: false,
        }
      })
    } catch (error) {
      const err = normalizeCaughtError(error)
      return tasks.map(task => failedResult(task, this.id, err))
    }
  }
}

export class ProviderRegistry {
  private readonly providers = new Map<string, TranslationProvider>()

  register(provider: TranslationProvider): void {
    this.providers.set(provider.id, provider)
  }

  get(id: string): TranslationProvider | undefined {
    return this.providers.get(id)
  }
}

export function createProviderInstance(config: ProviderConfig): TranslationProvider {
  if (config.presetId === 'google-free-translate') {
    return new GoogleFreeTranslateProvider(config)
  }
  if (config.presetId === 'azure-translator') {
    return new AzureTranslatorProvider(config)
  }
  return new OpenAICompatibleProvider(config)
}

export function createProviderRegistry(
  configs: Record<string, ProviderConfig>,
): ProviderRegistry {
  const registry = new ProviderRegistry()
  for (const config of Object.values(configs)) {
    registry.register(createProviderInstance(config))
  }
  return registry
}

export async function testProviderConnection(
  config: ProviderConfig,
): Promise<ProviderConnectionResult> {
  const startedAt = Date.now()
  if (!isProviderConfigured(config)) {
    return {
      ok: false,
      providerId: config.id,
      latencyMs: 0,
      messageCode: 'provider_not_configured',
    }
  }

  const provider = createProviderInstance(config)
  const sampleTask: TranslationTask = {
    id: 'connection-test',
    blockId: 'connection-test',
    sourceText: 'Hello world',
    requestText: 'Hello world',
    normalizedText: 'Hello world',
    textHash: 'connection-test',
    inlineTokens: [],
    sourceLang: 'en',
    targetLang: 'zh-Hans',
    providerId: config.id,
    model: config.values.model || config.presetId,
    promptVersion: 'v2',
    normalizeVersion: 'v1',
    cacheKey: 'connection-test',
    pageUrl: 'https://example.com',
    domain: 'example.com',
  }

  const [result] = await provider.translateBatch([sampleTask])
  const latencyMs = Math.max(0, Date.now() - startedAt)

  if (result?.status === 'success' && result.translatedText.trim().length > 0) {
    return {
      ok: true,
      providerId: config.id,
      latencyMs,
      messageCode: 'connection_success',
    }
  }

  const errorCode = result?.status === 'failed' ? result.error.code : 'unknown'
  return {
    ok: false,
    providerId: config.id,
    latencyMs,
    messageCode: mapErrorToConnectionCode(errorCode),
    detail: result?.status === 'failed' ? result.error.message : undefined,
  }
}

export function parseTranslatedArray(raw: string, expectedLength: number): string[] | null {
  const cleaned = raw
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim()

  const candidates = [cleaned]
  const start = cleaned.indexOf('[')
  const end = cleaned.lastIndexOf(']')
  if (start >= 0 && end > start) {
    candidates.push(cleaned.slice(start, end + 1))
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown
      if (Array.isArray(parsed) && parsed.length === expectedLength) {
        return parsed.map(item => String(item))
      }
      if (
        parsed &&
        typeof parsed === 'object' &&
        'translations' in parsed &&
        Array.isArray((parsed as { translations: unknown }).translations) &&
        (parsed as { translations: unknown[] }).translations.length === expectedLength
      ) {
        return (parsed as { translations: unknown[] }).translations.map(item => String(item))
      }
    } catch {
      // Try next candidate
    }
  }

  return null
}

function mapGoogleLanguage(code: string): string {
  if (code === 'zh-Hans') return 'zh-CN'
  if (code === 'zh-Hant') return 'zh-TW'
  return code || 'auto'
}

function mapErrorToConnectionCode(code: TranslationError['code']): ProviderConnectionMessageCode {
  switch (code) {
    case 'provider_not_configured':
      return 'provider_not_configured'
    case 'auth_error':
      return 'auth_failed'
    case 'rate_limit':
      return 'rate_limited'
    case 'network_error':
    case 'timeout':
      return 'network_error'
    case 'invalid_response':
      return 'invalid_response'
    default:
      return 'connection_failed'
  }
}

function httpError(status: number, providerName: string): TranslationError {
  if (status === 401 || status === 403) {
    return {
      code: 'auth_error',
      message: `${providerName} rejected authentication (${status}).`,
      retryable: false,
      status,
    }
  }
  if (status === 429) {
    return {
      code: 'rate_limit',
      message: `${providerName} rate limit exceeded (${status}).`,
      retryable: true,
      status,
    }
  }
  return {
    code: status >= 500 ? 'network_error' : 'unknown',
    message: `${providerName} request failed with HTTP ${status}.`,
    retryable: status >= 500 || status === 408,
    status,
  }
}

function notConfiguredError(): TranslationError {
  return {
    code: 'provider_not_configured',
    message: 'Translation provider is not configured.',
    retryable: false,
  }
}

function abortError(): TranslationError {
  return {
    code: 'aborted',
    message: 'Translation session cancelled.',
    retryable: false,
  }
}

const DEFAULT_REQUEST_TIMEOUT_MS = 30_000

function createTimeoutSignal(signal?: AbortSignal, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS): AbortSignal | undefined {
  if (typeof AbortSignal === 'undefined' || typeof AbortSignal.timeout !== 'function') {
    return signal
  }
  const timeoutSignal = AbortSignal.timeout(timeoutMs)
  if (!signal) return timeoutSignal
  if (typeof AbortSignal.any === 'function') {
    return AbortSignal.any([signal, timeoutSignal])
  }
  return signal
}

function normalizeCaughtError(error: unknown): TranslationError {
  if (error instanceof Error && error.name === 'TimeoutError') {
    return {
      code: 'timeout',
      message: 'Translation request timed out.',
      retryable: true,
    }
  }
  if (error instanceof Error && (error.name === 'AbortError' || (error as { code?: string }).code === 'translation_session_cancelled')) {
    return abortError()
  }
  return {
    code: 'network_error',
    message: error instanceof Error ? error.message : String(error),
    retryable: true,
  }
}

function failedResult(
  task: TranslationTask,
  providerId: string,
  error: TranslationError,
): TranslationResult {
  return {
    taskId: task.id,
    blockId: task.blockId,
    status: 'failed',
    error,
    providerId,
    fromCache: false,
  }
}
