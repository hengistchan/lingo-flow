import { describe, expect, it, vi } from 'vitest'
import type { PublicRuntimeSettings, TranslationResult, TranslationTask } from '../types'
import { PageTranslationController } from './controller'
import { segmentSentenceAtOffset } from './hover-translation'

const RUNTIME_SETTINGS: PublicRuntimeSettings = {
  sourceLang: 'auto',
  targetLang: 'zh-Hans',
  providerId: 'google-free-translate',
  model: 'google-free-translate',
  promptVersion: 'v2',
  normalizeVersion: 'v1',
  displayMode: 'bilingual',
  translationPosition: 'after',
  dynamicTranslation: false,
  showFloatingWidget: true,
  cacheEnabled: true,
  translationConcurrency: 2,
  excludedDomains: [],
}

describe('PageTranslationController & HoverTranslation', () => {
  it('translates page blocks, uses cache on repeat, and clears cleanly', async () => {
    document.body.innerHTML = `
      <article>
        <h1>Reading Flow</h1>
        <p>This first paragraph is long enough to be translated by the streamlined controller.</p>
        <p>This second paragraph verifies batch translation and cache reuse behavior.</p>
      </article>
    `

    const cacheStore = new Map<string, string>()
    let batchCalls = 0
    const runtime = {
      sendMessage: vi.fn(async (msg: any) => {
        if (msg.type === 'settings/getRuntime') {
          return { ok: true, data: RUNTIME_SETTINGS }
        }
        if (msg.type === 'translation-cache/resolve') {
          const hits: TranslationResult[] = []
          const misses: TranslationTask[] = []
          for (const task of msg.payload.tasks as TranslationTask[]) {
            const cached = cacheStore.get(task.cacheKey)
            if (cached) {
              hits.push({
                taskId: task.id,
                blockId: task.blockId,
                status: 'success',
                translatedText: cached,
                providerId: task.providerId,
                fromCache: true,
              })
            } else {
              misses.push(task)
            }
          }
          return { ok: true, data: { hits, misses } }
        }
        if (msg.type === 'translation/translateBatch') {
          batchCalls += 1
          const results: TranslationResult[] = (msg.payload.tasks as TranslationTask[]).map(task => {
            const translated = `译:${task.sourceText}`
            cacheStore.set(task.cacheKey, translated)
            return {
              taskId: task.id,
              blockId: task.blockId,
              status: 'success',
              translatedText: translated,
              providerId: task.providerId,
              fromCache: false,
            }
          })
          return { ok: true, data: { results } }
        }
        return { ok: true, data: {} }
      }),
    }

    const controller = new PageTranslationController({
      document,
      chromeRuntime: runtime as unknown as typeof chrome.runtime,
    })

    const first = await controller.translatePage({ targetLang: 'zh-Hans' })
    expect(first.status).toBe('done')
    expect(first.translatedBlocks).toBe(3)
    expect(batchCalls).toBe(1)
    expect(document.querySelectorAll('[data-lingoflow-translation]')).toHaveLength(3)
    expect(document.querySelector('[data-lingoflow-floating-pill="true"]')).toBeTruthy()

    const resolveCallsBeforeRepeat = runtime.sendMessage.mock.calls.filter(
      ([msg]) => msg.type === 'translation-cache/resolve',
    ).length
    const second = await controller.translatePage({ targetLang: 'zh-Hans' })
    const resolveCallsAfterRepeat = runtime.sendMessage.mock.calls.filter(
      ([msg]) => msg.type === 'translation-cache/resolve',
    ).length
    expect(second.status).toBe('done')
    expect(second.cacheHits).toBe(3)
    expect(batchCalls).toBe(1)
    expect(resolveCallsAfterRepeat).toBe(resolveCallsBeforeRepeat)

    await controller.clear()
    expect(document.querySelectorAll('[data-lingoflow-translation]')).toHaveLength(0)
    expect(document.querySelector('[data-lingoflow-floating-pill="true"]')).toBeNull()
  })

  it('segments sentences cleanly around cursor offset', () => {
    const text = 'First sentence here. Second sentence under pointer. Third sentence last.'
    const hit = segmentSentenceAtOffset(text, 25)
    expect(hit?.text).toBe('Second sentence under pointer.')
  })

  it('invalidates L1 cache via clearCache() and does not poison L1 with fallback provider output', async () => {
    document.body.innerHTML = `
      <article>
        <p>Paragraph verifying fallback provider cache isolation and explicit L1 invalidation.</p>
      </article>
    `

    let resolveCalls = 0
    let batchCalls = 0
    let useFallback = true
    const runtime = {
      sendMessage: vi.fn(async (msg: any) => {
        if (msg.type === 'settings/getRuntime') {
          return { ok: true, data: RUNTIME_SETTINGS }
        }
        if (msg.type === 'translation-cache/resolve') {
          resolveCalls += 1
          return { ok: true, data: { hits: [], misses: msg.payload.tasks } }
        }
        if (msg.type === 'translation/translateBatch') {
          batchCalls += 1
          const results: TranslationResult[] = (msg.payload.tasks as TranslationTask[]).map(task => ({
            taskId: task.id,
            blockId: task.blockId,
            status: 'success',
            translatedText: useFallback ? '后备译文' : '主引擎译文',
            providerId: useFallback ? 'fallback-provider' : task.providerId,
            fromCache: false,
          }))
          return { ok: true, data: { results } }
        }
        return { ok: true, data: {} }
      }),
    }

    const controller = new PageTranslationController({
      document,
      chromeRuntime: runtime as unknown as typeof chrome.runtime,
    })

    // First run uses fallback provider -> must NOT populate primary L1 cache
    await controller.translatePage({ targetLang: 'zh-Hans' })
    expect(batchCalls).toBe(1)

    // Second run with primary provider -> must miss L1 and hit primary provider
    useFallback = false
    await controller.translatePage({ targetLang: 'zh-Hans' })
    expect(batchCalls).toBe(2)

    // Third run -> hits primary L1 cache (no new resolve/batch calls)
    const resolvesBefore = resolveCalls
    await controller.translatePage({ targetLang: 'zh-Hans' })
    expect(resolveCalls).toBe(resolvesBefore)
    expect(batchCalls).toBe(2)

    // Explicit clearCache() -> forces fresh resolve + batch
    controller.clearCache()
    await controller.translatePage({ targetLang: 'zh-Hans' })
    expect(resolveCalls).toBe(resolvesBefore + 1)
    expect(batchCalls).toBe(3)
  })
})
