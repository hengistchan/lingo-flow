import { buildTranslationCacheKey } from '../cache'
import { extractBlocks, isGeneratedByLingoFlow, type ExtractedBlock } from '../dom'
import { FloatingModePill, PageRenderer } from '../renderer'
import { TranslationScheduler } from '../scheduler'
import { isDomainExcluded } from '../settings'
import { getDomain } from '../shared'
import { matchBuiltInSiteRule } from '../site-rules'
import type {
  MessageResponse,
  PageDisplayMode,
  PageTranslationStatus,
  PageTranslationStatusValue,
  PublicRuntimeSettings,
  TranslationResult,
  TranslationTask,
} from '../types'

type RuntimeMessenger = Pick<typeof chrome.runtime, 'sendMessage'>

export type PageControllerDependencies = {
  document?: Document
  chromeRuntime?: RuntimeMessenger
}

export type TranslatePageOptions = {
  targetLang?: string
  displayMode?: PageDisplayMode
}

export class PageTranslationController {
  private readonly doc: Document
  private readonly runtime: RuntimeMessenger
  private readonly renderer: PageRenderer
  private readonly pill: FloatingModePill

  private statusValue: PageTranslationStatusValue = 'idle'
  private sessionId: string | undefined
  private sessionSeq = 0
  private runEpoch = 0
  private suppressMutations = false
  private activeAbort: AbortController | null = null
  private activeRunPromise: Promise<PageTranslationStatus> | null = null

  private targetLang = 'zh-Hans'
  private displayMode: PageDisplayMode = 'bilingual'
  private dynamicEnabled = false
  private showFloatingWidget = true
  private excluded = false
  private lastError: string | undefined

  private readonly blocks = new Map<string, ExtractedBlock>()
  private readonly succeededIds = new Set<string>()
  private readonly failedIds = new Set<string>()
  private cacheHits = 0
  private cancelledBlocks = 0

  private readonly l1Cache = new Map<string, string>()
  private readonly maxL1CacheEntries = 1000
  private viewportObserver: IntersectionObserver | null = null
  private lazyElementMap = new WeakMap<Element, string>()
  private lazyPendingIds = new Set<string>()
  private lazyQueue: ExtractedBlock[] = []
  private lazyFlushTimer: ReturnType<typeof setTimeout> | null = null
  private lazySettings: PublicRuntimeSettings | null = null
  private lazyModeEnabled = false
  private pendingDynamicRescan = false

  private mutationObserver: MutationObserver | null = null
  private mutationDebounceTimer: ReturnType<typeof setTimeout> | null = null
  private lastUrl: string

  constructor(deps: PageControllerDependencies = {}) {
    this.doc = deps.document ?? document
    this.runtime = deps.chromeRuntime ?? chrome.runtime
    this.renderer = new PageRenderer(this.doc)
    this.lastUrl = this.doc.location?.href ?? ''
    this.pill = new FloatingModePill(this.doc, {
      onModeChange: mode => {
        this.setDisplayMode(mode)
      },
      onStop: () => {
        void this.cancelTranslation()
      },
    })
  }

  start(): void {
    this.doc.defaultView?.addEventListener('popstate', this.handleRouteChange)
    this.doc.defaultView?.addEventListener('hashchange', this.handleRouteChange)
  }

  stop(): void {
    this.runEpoch += 1
    if (this.activeAbort) {
      this.activeAbort.abort()
      this.activeAbort = null
    }
    this.doc.defaultView?.removeEventListener('popstate', this.handleRouteChange)
    this.doc.defaultView?.removeEventListener('hashchange', this.handleRouteChange)
    this.stopViewportObserver()
    this.stopDynamicObserver()
    this.pill.unmount()
  }

  clearCache(): void {
    this.l1Cache.clear()
  }

  getContext(): { sourceLang?: string; targetLang?: string } {
    if (this.statusValue === 'idle') return {}
    return { targetLang: this.targetLang }
  }

  getStatus(): PageTranslationStatus {
    const url = this.doc.location?.href ?? ''
    return {
      status: this.statusValue,
      sessionId: this.sessionId,
      url,
      domain: getDomain(url),
      targetLang: this.targetLang,
      displayMode: this.displayMode,
      dynamicTranslation: this.dynamicEnabled,
      excluded: this.excluded,
      totalBlocks: this.blocks.size,
      translatedBlocks: this.succeededIds.size,
      failedBlocks: this.failedIds.size,
      retryableBlocks: this.failedIds.size,
      cancelledBlocks: this.cancelledBlocks,
      cacheHits: this.cacheHits,
      lastError: this.lastError,
    }
  }

  async startTranslation(options: TranslatePageOptions = {}): Promise<PageTranslationStatus> {
    const epoch = ++this.runEpoch
    const settings = await this.fetchRuntimeSettings()
    if (epoch !== this.runEpoch) {
      return this.getStatus()
    }
    const url = this.doc.location?.href ?? ''
    const domain = getDomain(url)
    this.excluded = isDomainExcluded(domain, settings.excludedDomains)

    if (options.displayMode) {
      this.displayMode = options.displayMode
      this.renderer.setDisplayMode(options.displayMode)
    } else if (this.statusValue === 'idle') {
      this.displayMode = settings.displayMode
      this.renderer.setDisplayMode(settings.displayMode)
    }

    this.targetLang = options.targetLang ?? settings.targetLang
    this.showFloatingWidget = settings.showFloatingWidget
    this.pill.resetDismissal()

    // Cancel any previous running session and tear down stale lazy observers
    this.stopViewportObserver()
    this.lazyModeEnabled = true
    if (this.activeAbort) {
      await this.cancelTranslationInternal(false, false)
    }

    const sessionId = this.nextSessionId()
    const abortController = new AbortController()
    this.sessionId = sessionId
    this.activeAbort = abortController
    this.statusValue = 'translating'
    this.lastError = undefined
    this.cancelledBlocks = 0
    this.cacheHits = 0
    this.succeededIds.clear()
    this.failedIds.clear()
    this.blocks.clear()
    this.renderer.clear()

    if (settings.dynamicTranslation) {
      this.setDynamicTranslation(true)
    }

    this.syncPill()

    const runPromise = this.executeFullRun(sessionId, abortController.signal, settings, this.targetLang, true)
    this.activeRunPromise = runPromise
    void runPromise.finally(() => {
      if (this.activeRunPromise === runPromise) {
        this.activeRunPromise = null
      }
    })

    return this.getStatus()
  }

  async translatePage(options: TranslatePageOptions = {}): Promise<PageTranslationStatus> {
    const epoch = ++this.runEpoch
    const settings = await this.fetchRuntimeSettings()
    if (epoch !== this.runEpoch) {
      return this.getStatus()
    }
    const url = this.doc.location?.href ?? ''
    const domain = getDomain(url)
    this.excluded = isDomainExcluded(domain, settings.excludedDomains)

    if (options.displayMode) {
      this.displayMode = options.displayMode
      this.renderer.setDisplayMode(options.displayMode)
    } else if (this.statusValue === 'idle') {
      this.displayMode = settings.displayMode
      this.renderer.setDisplayMode(settings.displayMode)
    }

    this.targetLang = options.targetLang ?? settings.targetLang
    this.showFloatingWidget = settings.showFloatingWidget
    this.pill.resetDismissal()

    this.stopViewportObserver()
    this.lazyModeEnabled = false
    if (this.activeAbort) {
      await this.cancelTranslationInternal(false, false)
    }

    const sessionId = this.nextSessionId()
    const abortController = new AbortController()
    this.sessionId = sessionId
    this.activeAbort = abortController
    this.statusValue = 'translating'
    this.lastError = undefined
    this.cancelledBlocks = 0
    this.cacheHits = 0
    this.succeededIds.clear()
    this.failedIds.clear()
    this.blocks.clear()
    this.renderer.clear()

    if (settings.dynamicTranslation) {
      this.setDynamicTranslation(true)
    }
    this.syncPill()

    const runPromise = this.executeFullRun(sessionId, abortController.signal, settings, this.targetLang, false)
    this.activeRunPromise = runPromise
    try {
      return await runPromise
    } finally {
      if (this.activeRunPromise === runPromise) {
        this.activeRunPromise = null
      }
    }
  }

  async retryFailed(): Promise<PageTranslationStatus> {
    const failedEntries = [...this.failedIds]
      .map(id => this.blocks.get(id))
      .filter((entry): entry is ExtractedBlock => Boolean(entry && entry.binding.carrierElement.isConnected))

    if (failedEntries.length === 0) {
      return this.getStatus()
    }

    const epoch = ++this.runEpoch
    const settings = await this.fetchRuntimeSettings()
    if (epoch !== this.runEpoch) {
      return this.getStatus()
    }
    if (this.activeAbort) {
      await this.cancelTranslationInternal(false, false)
    }

    const sessionId = this.nextSessionId()
    const abortController = new AbortController()
    this.sessionId = sessionId
    this.activeAbort = abortController
    this.statusValue = 'translating'
    this.lastError = undefined
    this.cancelledBlocks = 0
    for (const entry of failedEntries) {
      this.failedIds.delete(entry.block.id)
    }
    this.syncPill()

    const runPromise = this.executeBlocks(
      failedEntries,
      sessionId,
      abortController.signal,
      settings,
      this.targetLang,
    )
    this.activeRunPromise = runPromise
    void runPromise.finally(() => {
      if (this.activeRunPromise === runPromise) {
        this.activeRunPromise = null
      }
    })

    return this.getStatus()
  }

  async cancelTranslation(): Promise<PageTranslationStatus> {
    return this.cancelTranslationInternal(true)
  }

  setDisplayMode(mode: PageDisplayMode): PageTranslationStatus {
    const prevMode = this.displayMode
    this.displayMode = mode
    this.suppressMutations = true
    try {
      this.renderer.setDisplayMode(mode)
    } finally {
      queueMicrotask(() => {
        this.suppressMutations = false
      })
    }
    if (prevMode === 'original' && mode !== 'original' && this.lazyQueue.length > 0 && this.isLazyActive()) {
      this.scheduleLazyFlush()
    }
    this.syncPill()
    return this.getStatus()
  }

  setDynamicTranslation(enabled: boolean): PageTranslationStatus {
    this.dynamicEnabled = enabled
    if (enabled) this.startDynamicObserver()
    else this.stopDynamicObserver()
    return this.getStatus()
  }

  async clear(): Promise<PageTranslationStatus> {
    this.runEpoch += 1
    if (this.activeAbort) {
      await this.cancelTranslationInternal(false, false)
    }
    this.stopViewportObserver()
    this.lazyModeEnabled = false
    this.pendingDynamicRescan = false
    this.stopDynamicObserver()
    this.dynamicEnabled = false
    this.renderer.clear()
    this.blocks.clear()
    this.succeededIds.clear()
    this.failedIds.clear()
    this.cacheHits = 0
    this.cancelledBlocks = 0
    this.lastError = undefined
    this.sessionId = undefined
    this.statusValue = 'idle'
    this.pill.unmount()
    return this.getStatus()
  }

  private async cancelTranslationInternal(
    markCancelled: boolean,
    advanceEpoch = true,
  ): Promise<PageTranslationStatus> {
    if (advanceEpoch) {
      this.runEpoch += 1
    }
    const cancellingSessionId = this.sessionId
    if (this.activeAbort) {
      this.activeAbort.abort()
      this.activeAbort = null
    }
    this.renderer.clearAllLoading()

    if (cancellingSessionId) {
      void this.sendMessage({
        type: 'translation/cancelSession',
        payload: { sessionId: cancellingSessionId },
      }).catch(() => {})
    }

    if (markCancelled) {
      this.stopViewportObserver()
      const remaining = Math.max(0, this.blocks.size - this.succeededIds.size - this.failedIds.size)
      this.cancelledBlocks = remaining
      this.statusValue = 'cancelled'
      this.syncPill()
    }

    return this.getStatus()
  }

  private async executeFullRun(
    sessionId: string,
    signal: AbortSignal,
    settings: PublicRuntimeSettings,
    targetLang: string,
    lazyViewport = false,
  ): Promise<PageTranslationStatus> {
    const url = this.doc.location?.href ?? ''
    const rule = matchBuiltInSiteRule(url)
    const extracted = await extractBlocks(this.doc, {
      ruleId: rule?.id ?? 'generic',
      contentRootSelectors: rule?.contentRoots,
      excludeSelectors: rule?.excludeSelectors,
      translatableSelectors: rule?.translatableSelectors,
      translationPosition: settings.translationPosition,
    })

    if (signal.aborted || this.sessionId !== sessionId) {
      return this.getStatus()
    }

    // Viewport-first ordering: translate visible blocks first for instant feedback
    const ordered = [
      ...extracted.filter(item => item.block.meta.inViewport),
      ...extracted.filter(item => !item.block.meta.inViewport),
    ]

    for (const item of ordered) {
      this.blocks.set(item.block.id, item)
    }

    if (ordered.length === 0) {
      this.statusValue = 'done'
      this.activeAbort = null
      this.syncPill()
      return this.getStatus()
    }

    const canLazyObserve =
      lazyViewport &&
      typeof this.doc.defaultView?.IntersectionObserver === 'function'

    if (canLazyObserve) {
      const immediate = ordered.filter(item => item.block.meta.inViewport)
      const deferred = ordered.filter(item => !item.block.meta.inViewport)

      if (deferred.length > 0) {
        this.startViewportObserver(deferred, settings)
      }

      if (immediate.length > 0) {
        return this.executeBlocks(immediate, sessionId, signal, settings, targetLang)
      }
      // All blocks are currently outside initial viewport check — let IntersectionObserver drive
      this.activeAbort = null
      this.statusValue = 'done'
      this.syncPill()
      return this.getStatus()
    }

    return this.executeBlocks(ordered, sessionId, signal, settings, targetLang)
  }

  private async executeBlocks(
    entries: ExtractedBlock[],
    sessionId: string,
    signal: AbortSignal,
    settings: PublicRuntimeSettings,
    targetLang: string,
  ): Promise<PageTranslationStatus> {
    const url = this.doc.location?.href ?? ''
    const domain = getDomain(url)

    const entryByBlockId = new Map(entries.map(entry => [entry.block.id, entry]))

    const tasks: TranslationTask[] = entries.map(({ block }) => ({
      id: `task_${sessionId}_${block.id}`,
      blockId: block.id,
      sourceText: block.sourceText,
      requestText: block.requestText,
      normalizedText: block.normalizedText,
      textHash: block.textHash,
      inlineTokens: block.inlineTokens,
      sourceLang: settings.sourceLang,
      targetLang,
      providerId: settings.providerId,
      model: settings.model,
      promptVersion: settings.promptVersion,
      normalizeVersion: settings.normalizeVersion,
      cacheKey: buildTranslationCacheKey({
        textHash: block.textHash,
        sourceLang: settings.sourceLang,
        targetLang,
        providerId: settings.providerId,
        model: settings.model,
        promptVersion: settings.promptVersion,
        normalizeVersion: settings.normalizeVersion,
      }),
      pageUrl: url,
      domain,
    }))

    let pendingTasks = tasks

    if (settings.cacheEnabled) {
      // L1 per-frame memory LRU cache check BEFORE renderLoading (zero DOM churn / zero IPC)
      const l1Hits: TranslationResult[] = []
      const l1Misses: TranslationTask[] = []
      for (const task of tasks) {
        const cachedText = this.getL1Cache(task.cacheKey)
        if (cachedText !== undefined) {
          l1Hits.push({
            taskId: task.id,
            blockId: task.blockId,
            status: 'success',
            translatedText: cachedText,
            providerId: task.providerId,
            fromCache: true,
          })
        } else {
          l1Misses.push(task)
        }
      }
      if (l1Hits.length > 0) {
        this.applyResults(l1Hits, targetLang)
        this.syncPill()
      }
      pendingTasks = l1Misses
    }

    if (pendingTasks.length > 0) {
      this.suppressMutations = true
      try {
        for (const task of pendingTasks) {
          const entry = entryByBlockId.get(task.blockId)
          if (entry) {
            this.renderer.renderLoading(entry.block, entry.binding)
          }
        }
      } finally {
        queueMicrotask(() => {
          this.suppressMutations = false
        })
      }
      this.syncPill()
    }

    if (settings.cacheEnabled) {

      if (pendingTasks.length > 0) {
        try {
          const resolved = await this.sendMessage<{
            hits: TranslationResult[]
            misses: TranslationTask[]
          }>({
            type: 'translation-cache/resolve',
            payload: { tasks: pendingTasks },
          })
          if (signal.aborted || this.sessionId !== sessionId) return this.getStatus()
          for (const hit of resolved.hits) {
            if (hit.status === 'success') {
              const matched = pendingTasks.find(t => t.id === hit.taskId)
              if (matched) this.setL1Cache(matched.cacheKey, hit.translatedText)
            }
          }
          this.applyResults(resolved.hits, targetLang)
          pendingTasks = resolved.misses
        } catch {
          // Proceed without cache on read error
        }
      }
    }

    if (pendingTasks.length > 0 && !signal.aborted && this.sessionId === sessionId) {
      const scheduler = new TranslationScheduler({
        maxItemsPerBatch: 10,
        maxCharsPerBatch: 3000,
        concurrency: settings.translationConcurrency,
        maxRetries: 1,
        retryDelayMs: 250,
      })

      await scheduler.run(
        pendingTasks,
        async batch => {
          if (signal.aborted || this.sessionId !== sessionId) return []
          try {
            const response = await this.sendMessage<{ results: TranslationResult[] }>({
              type: 'translation/translateBatch',
              payload: { tasks: batch, sessionId },
            })
            return response.results
          } catch (error) {
            const message = error instanceof Error ? error.message : String(error)
            return batch.map(task => ({
              taskId: task.id,
              blockId: task.blockId,
              status: 'failed' as const,
              error: {
                code: signal.aborted ? ('aborted' as const) : ('network_error' as const),
                message,
                retryable: !signal.aborted,
              },
              providerId: task.providerId,
              fromCache: false as const,
            }))
          }
        },
        {
          signal,
          onBatchComplete: batchResults => {
            if (signal.aborted || this.sessionId !== sessionId) return
            if (settings.cacheEnabled) {
              for (const res of batchResults) {
                if (res.status === 'success') {
                  const matched = pendingTasks.find(t => t.id === res.taskId)
                  // Guard against fallback-provider cache key poisoning
                  if (matched && res.providerId === matched.providerId) {
                    this.setL1Cache(matched.cacheKey, res.translatedText)
                  }
                }
              }
            }
            this.applyResults(batchResults, targetLang)
            this.syncPill()
          },
        },
      )
    }

    if (signal.aborted || this.sessionId !== sessionId) {
      this.renderer.clearAllLoading()
      return this.getStatus()
    }

    this.renderer.clearAllLoading()
    this.activeAbort = null

    if (this.failedIds.size === 0) {
      this.statusValue = 'done'
    } else if (this.succeededIds.size > 0) {
      this.statusValue = 'partial'
    } else {
      this.statusValue = 'failed'
    }

    this.syncPill()
    if (this.lazyQueue.length > 0 && this.isLazyActive()) {
      this.scheduleLazyFlush()
    } else if (this.pendingDynamicRescan && this.dynamicEnabled) {
      this.pendingDynamicRescan = false
      void this.translateNewlyRevealedBlocks()
    }
    return this.getStatus()
  }

  private applyResults(results: TranslationResult[], targetLang: string): void {
    if (results.length === 0) return
    const affectedElements: HTMLElement[] = []
    for (const result of results) {
      const entry = this.blocks.get(result.blockId)
      if (entry) affectedElements.push(entry.binding.carrierElement)
    }

    this.suppressMutations = true
    try {
      this.renderer.runWithViewportAnchor(() => {
        for (const result of results) {
          const entry = this.blocks.get(result.blockId)
          if (!entry) continue

          if (result.status === 'success') {
            const rendered = this.renderer.renderSuccess(
              entry.block,
              entry.binding,
              result.translatedText,
              targetLang,
            )
            if (rendered) {
              this.succeededIds.add(result.blockId)
              this.failedIds.delete(result.blockId)
              if (result.fromCache) this.cacheHits += 1
            }
          } else if (result.error.code !== 'aborted') {
            this.failedIds.add(result.blockId)
            this.lastError = result.error.message
            this.renderer.renderError(entry.block, entry.binding, result.error.message)
          }
        }
      }, affectedElements)
    } finally {
      queueMicrotask(() => {
        this.suppressMutations = false
      })
    }
  }

  private startDynamicObserver(): void {
    if (this.mutationObserver || !this.doc.body) return

    this.mutationObserver = new MutationObserver(mutations => {
      const currentUrl = this.doc.location?.href ?? ''
      if (currentUrl && currentUrl !== this.lastUrl) {
        this.handleRouteChange()
        return
      }
      if (this.suppressMutations) return

      const hasExternalMutation = mutations.some(mutation => {
        if (mutation.target instanceof HTMLElement && isGeneratedByLingoFlow(mutation.target)) {
          return false
        }
        if (mutation.type === 'attributes') {
          if (
            mutation.target instanceof HTMLElement &&
            mutation.attributeName === 'style' &&
            mutation.target.hasAttribute('data-lingoflow-source-hidden')
          ) {
            return false
          }
          return true
        }
        return Array.from(mutation.addedNodes).some(
          node => !(node instanceof HTMLElement && isGeneratedByLingoFlow(node)),
        )
      })

      if (!hasExternalMutation) return
      if (this.mutationDebounceTimer) clearTimeout(this.mutationDebounceTimer)
      this.mutationDebounceTimer = setTimeout(() => {
        void this.translateNewlyRevealedBlocks()
      }, 350)
    })

    this.mutationObserver.observe(this.doc.body, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['hidden', 'style', 'class', 'aria-hidden', 'open'],
    })
  }

  private stopDynamicObserver(): void {
    if (this.mutationDebounceTimer) {
      clearTimeout(this.mutationDebounceTimer)
      this.mutationDebounceTimer = null
    }
    this.mutationObserver?.disconnect()
    this.mutationObserver = null
  }

  private canContinueDynamic(epoch: number): boolean {
    return (
      epoch === this.runEpoch &&
      this.dynamicEnabled &&
      this.statusValue !== 'idle' &&
      this.statusValue !== 'cancelled' &&
      !this.activeAbort
    )
  }

  private async translateNewlyRevealedBlocks(): Promise<void> {
    const epoch = this.runEpoch
    if (this.activeAbort && this.dynamicEnabled && this.statusValue !== 'idle' && this.statusValue !== 'cancelled') {
      this.pendingDynamicRescan = true
      return
    }
    if (!this.canContinueDynamic(epoch)) return

    const url = this.doc.location?.href ?? ''
    const rule = matchBuiltInSiteRule(url)
    const settings = await this.fetchRuntimeSettings()
    if (!this.canContinueDynamic(epoch)) return

    const extracted = await extractBlocks(this.doc, {
      ruleId: rule?.id ?? 'generic',
      contentRootSelectors: rule?.contentRoots,
      excludeSelectors: rule?.excludeSelectors,
      translatableSelectors: rule?.translatableSelectors,
      translationPosition: settings.translationPosition,
    })

    if (!this.canContinueDynamic(epoch)) return

    const fresh = extracted.filter(entry => !this.blocks.has(entry.block.id))
    if (fresh.length === 0) return

    for (const entry of fresh) {
      this.blocks.set(entry.block.id, entry)
    }

    const canLazyObserve =
      this.lazyModeEnabled &&
      typeof this.doc.defaultView?.IntersectionObserver === 'function'

    let immediate = fresh
    if (canLazyObserve) {
      immediate = fresh.filter(entry => entry.block.meta.inViewport)
      const deferred = fresh.filter(entry => !entry.block.meta.inViewport)
      if (deferred.length > 0) {
        this.observeLazyEntries(deferred, settings)
      }
    }

    if (immediate.length === 0 || this.displayMode === 'original') {
      if (immediate.length > 0 && this.displayMode === 'original') {
        this.lazyQueue.push(...immediate)
      }
      this.syncPill()
      return
    }

    const sessionId = this.sessionId ?? this.nextSessionId()
    const abortController = new AbortController()
    this.sessionId = sessionId
    this.activeAbort = abortController
    this.statusValue = 'translating'
    this.syncPill()

    const runPromise = this.executeBlocks(immediate, sessionId, abortController.signal, settings, this.targetLang)
    this.activeRunPromise = runPromise
    try {
      await runPromise
    } finally {
      if (this.activeRunPromise === runPromise) {
        this.activeRunPromise = null
      }
    }
  }

  private readonly handleRouteChange = (): void => {
    const nextUrl = this.doc.location?.href ?? ''
    if (nextUrl === this.lastUrl) return
    this.lastUrl = nextUrl
    void this.clear()
  }

  private syncPill(): void {
    if (!this.showFloatingWidget) {
      this.pill.unmount()
      return
    }
    this.pill.update({
      mode: this.displayMode,
      status: this.statusValue,
      translated: this.succeededIds.size,
      total: this.blocks.size,
    })
  }

  private nextSessionId(): string {
    return `session_${Date.now()}_${++this.sessionSeq}`
  }

  private async fetchRuntimeSettings(): Promise<PublicRuntimeSettings> {
    return this.sendMessage<PublicRuntimeSettings>({ type: 'settings/getRuntime' })
  }

  private async sendMessage<T>(message: unknown): Promise<T> {
    const response = (await this.runtime.sendMessage(message)) as MessageResponse<T>
    if (!response?.ok) {
      throw new Error(response?.error?.message ?? 'LingoFlow runtime message failed')
    }
    return response.data
  }

  private getL1Cache(key: string): string | undefined {
    const value = this.l1Cache.get(key)
    if (value === undefined) return undefined
    // Refresh LRU recency
    this.l1Cache.delete(key)
    this.l1Cache.set(key, value)
    return value
  }

  private setL1Cache(key: string, value: string): void {
    if (this.l1Cache.has(key)) {
      this.l1Cache.delete(key)
    } else if (this.l1Cache.size >= this.maxL1CacheEntries) {
      const oldestKey = this.l1Cache.keys().next().value
      if (oldestKey !== undefined) {
        this.l1Cache.delete(oldestKey)
      }
    }
    this.l1Cache.set(key, value)
  }

  private startViewportObserver(entries: ExtractedBlock[], settings: PublicRuntimeSettings): void {
    this.stopViewportObserver()
    this.observeLazyEntries(entries, settings)
  }

  private observeLazyEntries(entries: ExtractedBlock[], settings: PublicRuntimeSettings): void {
    const ObserverCtor = this.doc.defaultView?.IntersectionObserver
    if (typeof ObserverCtor !== 'function') return

    this.lazySettings = settings
    let observer = this.viewportObserver
    if (!observer) {
      observer = new ObserverCtor(
        observedEntries => {
          let queuedAny = false
          for (const entry of observedEntries) {
            if (!entry.isIntersecting) continue
            const blockId = this.lazyElementMap.get(entry.target)
            observer?.unobserve(entry.target)
            if (!blockId || !this.lazyPendingIds.has(blockId)) continue
            this.lazyPendingIds.delete(blockId)
            const blockEntry = this.blocks.get(blockId)
            if (blockEntry && !this.succeededIds.has(blockId)) {
              this.lazyQueue.push(blockEntry)
              queuedAny = true
            }
          }

          if (this.lazyPendingIds.size === 0 && observer) {
            observer.disconnect()
            if (this.viewportObserver === observer) {
              this.viewportObserver = null
            }
          }

          if (queuedAny && this.isLazyActive()) {
            this.scheduleLazyFlush()
          }
        },
        { rootMargin: '600px 0px', threshold: 0.01 },
      )
      this.viewportObserver = observer
    }

    for (const item of entries) {
      this.lazyElementMap.set(item.binding.carrierElement, item.block.id)
      this.lazyPendingIds.add(item.block.id)
      observer.observe(item.binding.carrierElement)
    }
  }

  private scheduleLazyFlush(): void {
    if (this.lazyFlushTimer) return
    this.lazyFlushTimer = setTimeout(() => {
      this.lazyFlushTimer = null
      void this.flushLazyQueue()
    }, 50)
  }

  private isLazyActive(): boolean {
    return (
      this.statusValue !== 'idle' &&
      this.statusValue !== 'cancelled' &&
      this.displayMode !== 'original'
    )
  }

  private async flushLazyQueue(): Promise<void> {
    if (this.lazyQueue.length === 0) return
    if (this.statusValue === 'idle' || this.statusValue === 'cancelled') {
      this.lazyQueue = []
      return
    }
    if (this.displayMode === 'original') {
      // Keep queued visible blocks parked until the user switches back from Original mode
      return
    }
    if (this.activeAbort) {
      // executeBlocks() completion will drain lazyQueue without busy-polling
      return
    }

    const epoch = this.runEpoch
    const settings = this.lazySettings ?? (await this.fetchRuntimeSettings())
    if (epoch !== this.runEpoch || !this.isLazyActive() || this.activeAbort || this.lazyQueue.length === 0) {
      return
    }

    const batch = this.lazyQueue.splice(0, this.lazyQueue.length)
    const sessionId = this.sessionId ?? this.nextSessionId()
    const abortController = new AbortController()
    this.sessionId = sessionId
    this.activeAbort = abortController
    this.statusValue = 'translating'
    this.syncPill()

    const runPromise = this.executeBlocks(batch, sessionId, abortController.signal, settings, this.targetLang)
    this.activeRunPromise = runPromise
    try {
      await runPromise
    } finally {
      if (this.activeRunPromise === runPromise) {
        this.activeRunPromise = null
      }
    }
  }

  private stopViewportObserver(): void {
    if (this.lazyFlushTimer) {
      clearTimeout(this.lazyFlushTimer)
      this.lazyFlushTimer = null
    }
    this.viewportObserver?.disconnect()
    this.viewportObserver = null
    this.lazyPendingIds.clear()
    this.lazyQueue = []
    this.lazySettings = null
  }
}
