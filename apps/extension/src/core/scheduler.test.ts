import { describe, expect, it, vi } from 'vitest'
import { TranslationScheduler } from './scheduler'
import type { TranslationResult, TranslationTask } from './types'

function makeTask(index: number): TranslationTask {
  return {
    id: `t_${index}`,
    blockId: `b_${index}`,
    sourceText: `Paragraph ${index}`,
    requestText: `Paragraph ${index}`,
    normalizedText: `Paragraph ${index}`,
    textHash: `h_${index}`,
    inlineTokens: [],
    sourceLang: 'en',
    targetLang: 'zh-Hans',
    providerId: 'test',
    model: 'test',
    promptVersion: 'v2',
    normalizeVersion: 'v1',
    cacheKey: `k_${index}`,
    pageUrl: 'https://example.com',
    domain: 'example.com',
  }
}

describe('TranslationScheduler', () => {
  it('splits tasks into batches respecting maxItemsPerBatch', () => {
    const scheduler = new TranslationScheduler({ maxItemsPerBatch: 2, maxCharsPerBatch: 500 })
    const batches = scheduler.createBatches([makeTask(1), makeTask(2), makeTask(3), makeTask(4), makeTask(5)])
    expect(batches.map(b => b.length)).toEqual([2, 2, 1])
  })

  it('degrades via binary split when a multi-item batch gets invalid_response', async () => {
    const scheduler = new TranslationScheduler({
      maxItemsPerBatch: 4,
      concurrency: 1,
      maxRetries: 1,
      retryDelayMs: 0,
    })

    const executor = vi.fn(async (batch: TranslationTask[]): Promise<TranslationResult[]> => {
      if (batch.length > 1) {
        return batch.map(task => ({
          taskId: task.id,
          blockId: task.blockId,
          status: 'failed',
          error: { code: 'invalid_response', message: 'bad array', retryable: true },
          providerId: 'test',
          fromCache: false,
        }))
      }
      return batch.map(task => ({
        taskId: task.id,
        blockId: task.blockId,
        status: 'success',
        translatedText: `ZH:${task.sourceText}`,
        providerId: 'test',
        fromCache: false,
      }))
    })

    const results = await scheduler.run([makeTask(1), makeTask(2)], executor)
    expect(results).toHaveLength(2)
    expect(results.every(r => r.status === 'success')).toBe(true)
    expect(executor).toHaveBeenCalledTimes(3)
  })

  it('stops processing remaining batches when AbortSignal aborts', async () => {
    const scheduler = new TranslationScheduler({
      maxItemsPerBatch: 1,
      concurrency: 1,
      retryDelayMs: 0,
    })
    const abort = new AbortController()
    let calls = 0

    const results = await scheduler.run(
      [makeTask(1), makeTask(2), makeTask(3)],
      async batch => {
        calls += 1
        abort.abort()
        return batch.map(task => ({
          taskId: task.id,
          blockId: task.blockId,
          status: 'success',
          translatedText: 'ok',
          providerId: 'test',
          fromCache: false,
        }))
      },
      { signal: abort.signal },
    )

    expect(calls).toBe(1)
    expect(results).toHaveLength(0)
  })

  it('pauses and retries after HTTP 429 rate_limit errors', async () => {
    const scheduler = new TranslationScheduler({
      maxItemsPerBatch: 1,
      concurrency: 2,
      maxRetries: 0,
      retryDelayMs: 0,
      rateLimitBaseDelayMs: 5,
      maxRateLimitPauses: 2,
    })

    let attempts = 0
    const executor = vi.fn(async (batch: TranslationTask[]): Promise<TranslationResult[]> => {
      attempts += 1
      if (attempts === 1) {
        return batch.map(task => ({
          taskId: task.id,
          blockId: task.blockId,
          status: 'failed',
          error: { code: 'rate_limit', message: 'HTTP 429', retryable: true },
          providerId: 'test',
          fromCache: false,
        }))
      }
      return batch.map(task => ({
        taskId: task.id,
        blockId: task.blockId,
        status: 'success',
        translatedText: `ZH:${task.sourceText}`,
        providerId: 'test',
        fromCache: false,
      }))
    })

    const results = await scheduler.run([makeTask(1)], executor)
    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('success')
    if (results[0].status === 'success') {
      expect(results[0].translatedText).toBe('ZH:Paragraph 1')
    }
    expect(attempts).toBe(2)
  })

  it('stops retrying once maxRateLimitPauses is exhausted instead of falling through to short retry', async () => {
    const scheduler = new TranslationScheduler({
      maxItemsPerBatch: 1,
      concurrency: 1,
      maxRetries: 2,
      retryDelayMs: 1,
      rateLimitBaseDelayMs: 2,
      maxRateLimitPauses: 1,
    })

    let attempts = 0
    const results = await scheduler.run([makeTask(1)], async batch => {
      attempts += 1
      return batch.map(task => ({
        taskId: task.id,
        blockId: task.blockId,
        status: 'failed',
        error: { code: 'rate_limit', message: 'HTTP 429', retryable: true },
        providerId: 'test',
        fromCache: false,
      }))
    })

    expect(attempts).toBe(2) // initial + 1 rate-limit pause retry, no extra short retry
    expect(results).toHaveLength(1)
    expect(results[0].status).toBe('failed')
  })
})
