import { defineBackground } from 'wxt/utils/define-background'
import { buildTranslationCacheKey, TranslationCache } from '../src/core/cache'
import { getDomain } from '../src/core/shared'
import { createProviderRegistry, testProviderConnection } from '../src/core/providers'
import {
  createPublicRuntimeSettings,
  migrateSettings,
  SETTINGS_STORAGE_KEY,
  summarizeSettings,
} from '../src/core/settings'
import type {
  AppSettings,
  ExtensionMessage,
  MessageResponse,
  TranslationResult,
  TranslationTask,
} from '../src/core/types'
import {
  TranslationSessionRegistry,
  translationSessionCancelledError,
} from '../src/translation-session-registry'

const cache = new TranslationCache()
const sessions = new TranslationSessionRegistry()

async function readSettings(): Promise<AppSettings> {
  const stored = await chrome.storage.local.get(SETTINGS_STORAGE_KEY)
  return migrateSettings(stored[SETTINGS_STORAGE_KEY])
}

async function writeSettings(raw: unknown): Promise<AppSettings> {
  const normalized = migrateSettings(raw)
  await chrome.storage.local.set({ [SETTINGS_STORAGE_KEY]: normalized })
  return normalized
}

async function resolveCache(tasks: TranslationTask[]): Promise<{
  hits: TranslationResult[]
  misses: TranslationTask[]
}> {
  const settings = await readSettings()
  if (!settings.cacheEnabled || tasks.length === 0) {
    return { hits: [], misses: tasks }
  }

  const cached = await cache.getMany(tasks.map(task => task.cacheKey))
  const hits: TranslationResult[] = []
  const misses: TranslationTask[] = []

  for (const task of tasks) {
    const entry = cached.get(task.cacheKey)
    if (entry) {
      hits.push({
        taskId: task.id,
        blockId: task.blockId,
        status: 'success',
        translatedText: entry.translatedText,
        providerId: entry.providerId,
        fromCache: true,
      })
    } else {
      misses.push(task)
    }
  }

  return { hits, misses }
}

async function translateBatch(
  tasks: TranslationTask[],
  tabId: number | undefined,
  sessionId: string | undefined,
): Promise<{ results: TranslationResult[] }> {
  if (tasks.length === 0) return { results: [] }
  const settings = await readSettings()
  const registry = createProviderRegistry(settings.providers)

  const primaryId = tasks[0].providerId || settings.defaultProviderId
  const primary = registry.get(primaryId) ?? registry.get(settings.defaultProviderId)
  if (!primary) {
    return {
      results: tasks.map(task => ({
        taskId: task.id,
        blockId: task.blockId,
        status: 'failed',
        error: {
          code: 'provider_not_configured',
          message: 'No translation provider is configured.',
          retryable: false,
        },
        providerId: primaryId,
        fromCache: false,
      })),
    }
  }

  let results: TranslationResult[]
  try {
    results = await sessions.run(tabId, sessionId, async signal => {
      const primaryResults = await primary.translateBatch(tasks, { signal })
      if (signal?.aborted) throw translationSessionCancelledError()

      // Fallback provider for failed retryable tasks if configured
      const fallbackId = settings.fallbackProviderId
      const fallback = fallbackId && fallbackId !== primary.id ? registry.get(fallbackId) : undefined
      if (!fallback) return primaryResults

      const failedTasks: TranslationTask[] = []
      const failedIndices: number[] = []
      primaryResults.forEach((res, idx) => {
        if (res.status === 'failed' && res.error.code !== 'aborted') {
          failedTasks.push(tasks[idx])
          failedIndices.push(idx)
        }
      })

      if (failedTasks.length === 0) return primaryResults
      const fallbackResults = await fallback.translateBatch(failedTasks, { signal })
      if (signal?.aborted) throw translationSessionCancelledError()

      const merged = [...primaryResults]
      failedIndices.forEach((origIdx, fbIdx) => {
        if (fallbackResults[fbIdx]?.status === 'success') {
          merged[origIdx] = fallbackResults[fbIdx]
        }
      })
      return merged
    })
  } catch (error) {
    const isAborted =
      error instanceof Error &&
      (error.name === 'AbortError' || (error as { code?: string }).code === 'translation_session_cancelled')
    return {
      results: tasks.map(task => ({
        taskId: task.id,
        blockId: task.blockId,
        status: 'failed',
        error: {
          code: isAborted ? 'aborted' : 'network_error',
          message: error instanceof Error ? error.message : String(error),
          retryable: !isAborted,
        },
        providerId: primary.id,
        fromCache: false,
      })),
    }
  }

  if (settings.cacheEnabled) {
    const toStore = results
      .map((res, idx) => ({ res, task: tasks[idx] }))
      .filter(
        (pair): pair is { res: Extract<TranslationResult, { status: 'success' }>; task: TranslationTask } =>
          pair.res.status === 'success' && !pair.res.fromCache,
      )
      .map(({ res, task }) => {
        const usedFallback = res.providerId !== task.providerId
        const providerCfg = settings.providers[res.providerId]
        const model = usedFallback
          ? (providerCfg?.values.model || providerCfg?.presetId || res.providerId)
          : task.model
        const cacheKey = usedFallback
          ? buildTranslationCacheKey({
              textHash: task.textHash,
              sourceLang: task.sourceLang,
              targetLang: task.targetLang,
              providerId: res.providerId,
              model,
              promptVersion: task.promptVersion,
              normalizeVersion: task.normalizeVersion,
            })
          : task.cacheKey
        return {
          cacheKey,
          domain: task.domain,
          sourceLang: task.sourceLang,
          targetLang: task.targetLang,
          providerId: res.providerId,
          model,
          translatedText: res.translatedText,
        }
      })

    if (toStore.length > 0) {
      void cache.setMany(toStore, settings.cacheMaxEntries).catch(() => {})
    }
  }

  return { results }
}

async function handleMessage(
  message: ExtensionMessage,
  sender: chrome.runtime.MessageSender,
): Promise<MessageResponse> {
  try {
    switch (message.type) {
      case 'settings/get':
        return { ok: true, data: await readSettings() }
      case 'settings/getSummary':
        return { ok: true, data: summarizeSettings(await readSettings()) }
      case 'settings/getRuntime':
        return { ok: true, data: createPublicRuntimeSettings(await readSettings()) }
      case 'settings/save':
        return { ok: true, data: await writeSettings(message.payload.settings) }
      case 'provider/test':
        return { ok: true, data: await testProviderConnection(message.payload.provider) }
      case 'translation-cache/resolve':
        return { ok: true, data: await resolveCache(message.payload.tasks) }
      case 'translation-cache/stats':
        return { ok: true, data: await cache.stats() }
      case 'translation-cache/clear':
        if (message.payload?.domain) {
          const removed = await cache.clearDomain(message.payload.domain)
          void broadcastClearL1Cache(message.payload.domain)
          return { ok: true, data: { removed } }
        }
        await cache.clear()
        void broadcastClearL1Cache()
        return { ok: true, data: { cleared: true } }
      case 'translation/translateBatch':
        return {
          ok: true,
          data: await translateBatch(
            message.payload.tasks,
            sender.tab?.id,
            message.payload.sessionId,
          ),
        }
      case 'translation/cancelSession':
        return {
          ok: true,
          data: sessions.cancel(sender.tab?.id, message.payload.sessionId),
        }
      default:
        return {
          ok: false,
          error: { code: 'unknown_message', message: `Unsupported message: ${String((message as { type?: string }).type)}` },
        }
    }
  } catch (error) {
    return {
      ok: false,
      error: {
        code: 'internal_error',
        message: error instanceof Error ? error.message : String(error),
      },
    }
  }
}

async function triggerHoveredSentenceTranslation(tabId: number): Promise<void> {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'page/translateHoveredText' })
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['lingoflow-content.js'],
    })
    await chrome.tabs.sendMessage(tabId, { type: 'page/translateHoveredText' })
  }
}

export default defineBackground(() => {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || typeof message !== 'object' || !('type' in message)) return false
    const type = String((message as { type: string }).type)
    if (type.startsWith('page/')) return false

    void handleMessage(message as ExtensionMessage, sender).then(sendResponse)
    return true
  })

  chrome.commands?.onCommand.addListener(command => {
    if (command !== 'translate-hovered-text') return
    void chrome.tabs.query({ active: true, currentWindow: true }).then(([tab]) => {
      if (tab?.id !== undefined) {
        void triggerHoveredSentenceTranslation(tab.id).catch(() => {})
      }
    })
  })
})

async function broadcastClearL1Cache(domain?: string): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.tabs?.query || !chrome.tabs?.sendMessage) return
  try {
    const tabs = await chrome.tabs.query({})
    for (const tab of tabs) {
      if (typeof tab.id !== 'number') continue
      if (domain && tab.url && getDomain(tab.url) !== domain) continue
      void chrome.tabs.sendMessage(tab.id, { type: 'page/clearCache' }).catch(() => {})
    }
  } catch {
    // Ignore tab broadcast failures
  }
}
