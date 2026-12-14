import type { TranslationResult, TranslationTask } from './types'

export type SchedulerOptions = {
  maxItemsPerBatch?: number
  maxCharsPerBatch?: number
  concurrency?: number
  maxRetries?: number
  retryDelayMs?: number
  rateLimitBaseDelayMs?: number
  maxRateLimitPauses?: number
}

export type BatchExecutor = (
  tasks: TranslationTask[],
  signal?: AbortSignal,
) => Promise<TranslationResult[]>

export class TranslationScheduler {
  private readonly maxItemsPerBatch: number
  private readonly maxCharsPerBatch: number
  private readonly concurrency: number
  private readonly maxRetries: number
  private readonly retryDelayMs: number
  private readonly rateLimitBaseDelayMs: number
  private readonly maxRateLimitPauses: number

  constructor(options: SchedulerOptions = {}) {
    this.maxItemsPerBatch = Math.max(1, options.maxItemsPerBatch ?? 10)
    this.maxCharsPerBatch = Math.max(200, options.maxCharsPerBatch ?? 3000)
    this.concurrency = Math.max(1, options.concurrency ?? 4)
    this.maxRetries = Math.max(0, options.maxRetries ?? 1)
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 300)
    this.rateLimitBaseDelayMs = Math.max(0, options.rateLimitBaseDelayMs ?? 2000)
    this.maxRateLimitPauses = Math.max(0, options.maxRateLimitPauses ?? 3)
  }

  createBatches(tasks: TranslationTask[]): TranslationTask[][] {
    const batches: TranslationTask[][] = []
    let current: TranslationTask[] = []
    let currentChars = 0

    for (const task of tasks) {
      const taskChars = task.requestText.length
      if (
        current.length > 0 &&
        (current.length >= this.maxItemsPerBatch || currentChars + taskChars > this.maxCharsPerBatch)
      ) {
        batches.push(current)
        current = []
        currentChars = 0
      }
      current.push(task)
      currentChars += taskChars
    }

    if (current.length > 0) batches.push(current)
    return batches
  }

  async run(
    tasks: TranslationTask[],
    executor: BatchExecutor,
    options?: {
      signal?: AbortSignal
      onBatchComplete?: (results: TranslationResult[]) => void
    },
  ): Promise<TranslationResult[]> {
    if (tasks.length === 0) return []
    const batches = this.createBatches(tasks)
    const allResults: TranslationResult[] = []
    let cursor = 0
    const rateLimitState = {
      pauseUntil: 0,
      consecutiveHits: 0,
    }

    const worker = async () => {
      while (cursor < batches.length) {
        if (options?.signal?.aborted) return
        const batchIndex = cursor++
        const batch = batches[batchIndex]
        const results = await this.executeBatchWithFallback(
          batch,
          executor,
          options?.signal,
          rateLimitState,
        )
        if (options?.signal?.aborted) return
        allResults.push(...results)
        options?.onBatchComplete?.(results)
      }
    }

    const workers = Array.from(
      { length: Math.min(this.concurrency, batches.length) },
      () => worker(),
    )
    await Promise.all(workers)
    return allResults
  }

  private async executeBatchWithFallback(
    batch: TranslationTask[],
    executor: BatchExecutor,
    signal?: AbortSignal,
    rateLimitState: { pauseUntil: number; consecutiveHits: number } = {
      pauseUntil: 0,
      consecutiveHits: 0,
    },
  ): Promise<TranslationResult[]> {
    const resolvedByTaskId = new Map<string, TranslationResult>()
    let pending = [...batch]
    let rateLimitRetries = 0
    let attempt = 0

    while (attempt <= this.maxRetries) {
      if (signal?.aborted) return []
      let remainingPause = rateLimitState.pauseUntil - Date.now()
      while (remainingPause > 0) {
        const staggerMs =
          this.concurrency > 1 && this.rateLimitBaseDelayMs > 0
            ? Math.round(Math.random() * Math.min(250, this.rateLimitBaseDelayMs))
            : 0
        await delay(remainingPause + staggerMs, signal)
        if (signal?.aborted) return []
        remainingPause = rateLimitState.pauseUntil - Date.now()
      }

      const attemptResults = await executor(pending, signal)
      if (signal?.aborted) return []

      const nextPending: TranslationTask[] = []
      const retryableFailedResults: TranslationResult[] = []
      let hitRateLimit = false
      let anySuccess = false

      for (let i = 0; i < pending.length; i++) {
        const task = pending[i]
        const res = attemptResults[i]
        if (!res) continue
        resolvedByTaskId.set(task.id, res)
        if (res.status === 'success') {
          anySuccess = true
        } else if (res.error.retryable) {
          if (res.error.code === 'rate_limit') hitRateLimit = true
          nextPending.push(task)
          retryableFailedResults.push(res)
        }
      }

      if (anySuccess && !hitRateLimit) {
        rateLimitState.consecutiveHits = 0
      }

      if (nextPending.length === 0) break

      if (hitRateLimit) {
        if (rateLimitRetries >= this.maxRateLimitPauses) {
          // Exhausted rate-limit pauses: do not fall through to unthrottled short retry
          break
        }
        rateLimitRetries += 1
        const now = Date.now()
        // Deduplicate concurrent workers hitting the same rate-limit wave
        if (now >= rateLimitState.pauseUntil) {
          rateLimitState.consecutiveHits += 1
          const backoff = Math.min(
            30_000,
            this.rateLimitBaseDelayMs * 2 ** Math.max(0, rateLimitState.consecutiveHits - 1),
          )
          const jitter = Math.round(backoff * 0.1 * Math.random())
          rateLimitState.pauseUntil = now + backoff + jitter
        }
        pending = nextPending
        continue
      }

      // Binary-split degrade on batch mismatch or invalid_response when pending has >1 item
      const batchFormatFailed =
        nextPending.length > 1 &&
        retryableFailedResults.every(r => r.status === 'failed' && r.error.code === 'invalid_response')
      if (batchFormatFailed) {
        const mid = Math.ceil(nextPending.length / 2)
        const left = await this.executeBatchWithFallback(
          nextPending.slice(0, mid),
          executor,
          signal,
          rateLimitState,
        )
        const right = await this.executeBatchWithFallback(
          nextPending.slice(mid),
          executor,
          signal,
          rateLimitState,
        )
        for (const r of [...left, ...right]) {
          resolvedByTaskId.set(r.taskId, r)
        }
        break
      }

      pending = nextPending
      attempt += 1
      if (attempt <= this.maxRetries && this.retryDelayMs > 0) {
        await delay(this.retryDelayMs * attempt, signal)
      }
    }

    return batch
      .map(task => resolvedByTaskId.get(task.id))
      .filter((res): res is TranslationResult => Boolean(res))
  }
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal?.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(timer)
      resolve()
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
