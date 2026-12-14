import type { TranslationResult, TranslationTask } from './types'

export type SchedulerOptions = {
  maxItemsPerBatch?: number
  maxCharsPerBatch?: number
  concurrency?: number
  maxRetries?: number
  retryDelayMs?: number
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

  constructor(options: SchedulerOptions = {}) {
    this.maxItemsPerBatch = Math.max(1, options.maxItemsPerBatch ?? 10)
    this.maxCharsPerBatch = Math.max(200, options.maxCharsPerBatch ?? 3000)
    this.concurrency = Math.max(1, options.concurrency ?? 4)
    this.maxRetries = Math.max(0, options.maxRetries ?? 1)
    this.retryDelayMs = Math.max(0, options.retryDelayMs ?? 300)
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

    const worker = async () => {
      while (cursor < batches.length) {
        if (options?.signal?.aborted) return
        const batchIndex = cursor++
        const batch = batches[batchIndex]
        const results = await this.executeBatchWithFallback(batch, executor, options?.signal)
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
  ): Promise<TranslationResult[]> {
    let lastResults: TranslationResult[] = []

    for (let attempt = 0; attempt <= this.maxRetries; attempt++) {
      if (signal?.aborted) return []
      lastResults = await executor(batch, signal)
      if (signal?.aborted) return []

      const allSucceeded = lastResults.length === batch.length && lastResults.every(r => r.status === 'success')
      if (allSucceeded) return lastResults

      const anyRetryable = lastResults.some(r => r.status === 'failed' && r.error.retryable)
      if (!anyRetryable) break

      // Binary-split degrade on batch mismatch or invalid_response when batch has >1 item
      const batchFormatFailed =
        batch.length > 1 &&
        lastResults.every(r => r.status === 'failed' && r.error.code === 'invalid_response')
      if (batchFormatFailed) {
        const mid = Math.ceil(batch.length / 2)
        const left = await this.executeBatchWithFallback(batch.slice(0, mid), executor, signal)
        const right = await this.executeBatchWithFallback(batch.slice(mid), executor, signal)
        return [...left, ...right]
      }

      if (attempt < this.maxRetries && this.retryDelayMs > 0) {
        await delay(this.retryDelayMs * (attempt + 1), signal)
      }
    }

    return lastResults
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
