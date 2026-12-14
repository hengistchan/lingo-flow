import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  GoogleFreeTranslateProvider,
  OpenAICompatibleProvider,
  parseTranslatedArray,
  testProviderConnection,
} from './providers'
import { isProviderConfigured, restoreInlineTokens } from './shared'
import type { ProviderConfig, TranslationTask } from './types'

function makeTask(overrides: Partial<TranslationTask> = {}): TranslationTask {
  return {
    id: 'task_1',
    blockId: 'block_1',
    sourceText: 'Run npm test now.',
    requestText: 'Run ⟦LF:0⟧ now.',
    normalizedText: 'Run npm test now.',
    textHash: 'abc123',
    inlineTokens: [{ id: '⟦LF:0⟧', type: 'code', text: 'npm test' }],
    sourceLang: 'en',
    targetLang: 'zh-Hans',
    providerId: 'openai-compatible',
    model: 'gpt-4o-mini',
    promptVersion: 'v2',
    normalizeVersion: 'v1',
    cacheKey: 'k1',
    pageUrl: 'https://example.com',
    domain: 'example.com',
    ...overrides,
  }
}

describe('providers', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('parses fenced or plain JSON translation arrays', () => {
    expect(parseTranslatedArray('["你好", "世界"]', 2)).toEqual(['你好', '世界'])
    expect(parseTranslatedArray('```json\n["你好"]\n```', 1)).toEqual(['你好'])
    expect(parseTranslatedArray('{"translations": ["你好"]}', 1)).toEqual(['你好'])
    expect(parseTranslatedArray('["only one"]', 2)).toBeNull()
  })

  it('translates via OpenAI-compatible provider and restores inline tokens', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '["立即运行 ⟦LF:0⟧。"]' } }],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const config: ProviderConfig = {
      id: 'openai-compatible',
      presetId: 'openai-compatible',
      name: 'OpenAI-compatible',
      values: {
        baseUrl: 'https://api.example.com/v1',
        apiKey: 'secret',
        model: 'gpt-4o-mini',
        reasoningEffort: 'minimal',
        disableThinking: 'true',
      },
    }

    const provider = new OpenAICompatibleProvider(config)
    const [result] = await provider.translateBatch([makeTask()])

    expect(result.status).toBe('success')
    if (result.status === 'success') {
      expect(result.translatedText).toBe('立即运行 npm test。')
    }

    const sentBody = JSON.parse(fetchMock.mock.calls[0][1].body as string)
    expect(sentBody.reasoning_effort).toBe('minimal')
    expect(sentBody.enable_thinking).toBe(false)
  })

  it('translates via Google Free provider and maps zh-Hans to zh-CN', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [[['立即运行 ⟦LF:0⟧。', 'Run ⟦LF:0⟧ now.']], null, 'en'],
    })
    vi.stubGlobal('fetch', fetchMock)

    const provider = new GoogleFreeTranslateProvider({
      id: 'google-free-translate',
      presetId: 'google-free-translate',
      name: 'Google Translate Free',
      values: {},
    })

    const [result] = await provider.translateBatch([makeTask({ providerId: 'google-free-translate' })])
    expect(fetchMock.mock.calls[0][0]).toContain('tl=zh-CN')
    expect(result.status).toBe('success')
    if (result.status === 'success') {
      expect(result.translatedText).toBe('立即运行 npm test。')
      expect(result.detectedSourceLang).toBe('en')
    }
  })

  it('reports provider_not_configured when testing incomplete provider', async () => {
    const res = await testProviderConnection({
      id: 'openai-compatible',
      presetId: 'openai-compatible',
      name: 'OpenAI-compatible',
      values: { baseUrl: 'https://api.openai.com/v1', apiKey: '', model: 'gpt-4o-mini' },
    })
    expect(res.ok).toBe(false)
    expect(res.messageCode).toBe('provider_not_configured')
  })

  it('restores multi-digit inline tokens and preserves special $ replacement sequences', () => {
    const tokens = Array.from({ length: 12 }, (_, idx) => ({
      id: `⟦LF:${idx}⟧`,
      type: 'code' as const,
      text: idx === 1 ? '$& $1 $$' : `tok_${idx}`,
    }))
    const restored = restoreInlineTokens('A ⟦LF:1⟧ B ⟦LF:10⟧ C LF:11 D', tokens)
    expect(restored).toBe('A $& $1 $$ B tok_10 C tok_11 D')
  })

  it('allows empty apiKey for custom/localhost OpenAI-compatible providers and omits Authorization header', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        choices: [{ message: { content: '["本地翻译"]' } }],
      }),
    })
    vi.stubGlobal('fetch', fetchMock)

    const localConfig: ProviderConfig = {
      id: 'custom-ollama',
      presetId: 'openai-compatible',
      name: 'Local Ollama',
      values: { baseUrl: 'http://localhost:11434/v1', apiKey: '', model: 'qwen3' },
    }
    expect(isProviderConfigured(localConfig)).toBe(true)

    const provider = new OpenAICompatibleProvider(localConfig)
    const [result] = await provider.translateBatch([makeTask({ providerId: 'custom-ollama' })])
    expect(result.status).toBe('success')
    const sentHeaders = fetchMock.mock.calls[0][1].headers as Record<string, string>
    expect(sentHeaders.Authorization).toBeUndefined()
  })
})
