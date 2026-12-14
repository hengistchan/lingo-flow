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
})
