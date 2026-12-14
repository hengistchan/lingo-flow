import { isProviderConfigured, NORMALIZE_VERSION, resolveSupportedLanguage } from './shared'
import type {
  AppSettings,
  PageDisplayMode,
  ProviderConfig,
  PublicRuntimeSettings,
  SettingsSummary,
  TranslationPosition,
  UiLanguagePreference,
  UiThemePreference,
} from './types'

export const SETTINGS_STORAGE_KEY = 'lingoflow:settings'
export const CURRENT_SETTINGS_VERSION = 7
export const DEFAULT_PROMPT_VERSION = 'v2'
export const DEFAULT_TRANSLATION_CONCURRENCY = 4
export const MIN_TRANSLATION_CONCURRENCY = 1
export const MAX_TRANSLATION_CONCURRENCY = 8

export function createDefaultProviders(): Record<string, ProviderConfig> {
  return {
    'google-free-translate': {
      id: 'google-free-translate',
      presetId: 'google-free-translate',
      name: 'Google Translate Free',
      values: {},
    },
    'openai-compatible': {
      id: 'openai-compatible',
      presetId: 'openai-compatible',
      name: 'OpenAI-compatible',
      values: {
        baseUrl: 'https://api.openai.com/v1',
        apiKey: '',
        model: 'gpt-4o-mini',
        reasoningEffort: 'auto',
        disableThinking: 'false',
      },
    },
    'azure-translator': {
      id: 'azure-translator',
      presetId: 'azure-translator',
      name: 'Azure Translator',
      values: {
        endpoint: 'https://api.cognitive.microsofttranslator.com',
        key: '',
        region: '',
      },
    },
  }
}

export const DEFAULT_SETTINGS: AppSettings = {
  version: CURRENT_SETTINGS_VERSION,
  uiLanguage: 'auto',
  uiTheme: 'system',
  sourceLang: 'auto',
  targetLang: 'zh-Hans',
  defaultProviderId: 'google-free-translate',
  fallbackProviderId: '',
  providers: createDefaultProviders(),
  displayMode: 'bilingual',
  translationPosition: 'after',
  dynamicTranslation: true,
  showFloatingWidget: true,
  cacheEnabled: true,
  cacheMaxEntries: 50000,
  translationConcurrency: DEFAULT_TRANSLATION_CONCURRENCY,
  excludedDomains: [],
}

export function normalizeDomain(input: string): string {
  const trimmed = input.trim().toLowerCase()
  if (!trimmed) return ''
  try {
    const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    return new URL(withScheme).hostname.toLowerCase()
  } catch {
    return trimmed.replace(/^[^a-z0-9]+|[^a-z0-9.-]+/g, '')
  }
}

export function isDomainExcluded(domain: string, excludedDomains: string[]): boolean {
  const normalized = normalizeDomain(domain)
  if (!normalized || excludedDomains.length === 0) return false
  return excludedDomains.some(entry => {
    const candidate = normalizeDomain(entry)
    return candidate.length > 0 && (normalized === candidate || normalized.endsWith(`.${candidate}`))
  })
}

export function migrateSettings(raw: unknown): AppSettings {
  const input = (raw && typeof raw === 'object' ? raw : {}) as Partial<AppSettings>
  const defaults = createDefaultProviders()
  const mergedProviders: Record<string, ProviderConfig> = {}

  const rawProviders = input.providers && typeof input.providers === 'object' ? input.providers : {}
  for (const [id, preset] of Object.entries(defaults)) {
    const existing = rawProviders[id]
    mergedProviders[id] = existing
      ? {
          id,
          presetId: existing.presetId || preset.presetId,
          name: existing.name || preset.name,
          values: { ...preset.values, ...(existing.values ?? {}) },
        }
      : { ...preset, values: { ...preset.values } }
  }

  for (const [id, config] of Object.entries(rawProviders)) {
    if (id in mergedProviders || !config || typeof config !== 'object') continue
    mergedProviders[id] = {
      id,
      presetId: config.presetId || 'openai-compatible',
      name: config.name || id,
      values: { ...(config.values ?? {}) },
    }
  }

  const defaultProviderId =
    input.defaultProviderId && input.defaultProviderId in mergedProviders
      ? input.defaultProviderId
      : DEFAULT_SETTINGS.defaultProviderId

  const fallbackProviderId =
    input.fallbackProviderId &&
    input.fallbackProviderId !== defaultProviderId &&
    input.fallbackProviderId in mergedProviders
      ? input.fallbackProviderId
      : ''

  const excludedDomains = Array.isArray(input.excludedDomains)
    ? [...new Set(input.excludedDomains.map(normalizeDomain).filter(Boolean))]
    : []

  return {
    version: CURRENT_SETTINGS_VERSION,
    uiLanguage: isUiLanguage(input.uiLanguage) ? input.uiLanguage : DEFAULT_SETTINGS.uiLanguage,
    uiTheme: isUiTheme(input.uiTheme) ? input.uiTheme : DEFAULT_SETTINGS.uiTheme,
    sourceLang: resolveSupportedLanguage(input.sourceLang ?? 'auto', 'auto'),
    targetLang: resolveSupportedLanguage(input.targetLang ?? 'zh-Hans', 'zh-Hans'),
    defaultProviderId,
    fallbackProviderId,
    providers: mergedProviders,
    displayMode: isDisplayMode(input.displayMode) ? input.displayMode : DEFAULT_SETTINGS.displayMode,
    translationPosition: isTranslationPosition(input.translationPosition)
      ? input.translationPosition
      : DEFAULT_SETTINGS.translationPosition,
    dynamicTranslation:
      typeof input.dynamicTranslation === 'boolean'
        ? input.dynamicTranslation
        : DEFAULT_SETTINGS.dynamicTranslation,
    showFloatingWidget:
      typeof input.showFloatingWidget === 'boolean'
        ? input.showFloatingWidget
        : DEFAULT_SETTINGS.showFloatingWidget,
    cacheEnabled:
      typeof input.cacheEnabled === 'boolean' ? input.cacheEnabled : DEFAULT_SETTINGS.cacheEnabled,
    cacheMaxEntries: clampInteger(
      input.cacheMaxEntries,
      100,
      500000,
      DEFAULT_SETTINGS.cacheMaxEntries,
    ),
    translationConcurrency: clampInteger(
      input.translationConcurrency,
      MIN_TRANSLATION_CONCURRENCY,
      MAX_TRANSLATION_CONCURRENCY,
      DEFAULT_TRANSLATION_CONCURRENCY,
    ),
    excludedDomains,
  }
}

export function summarizeSettings(settings: AppSettings): SettingsSummary {
  const provider = settings.providers[settings.defaultProviderId]
  return {
    uiLanguage: settings.uiLanguage,
    uiTheme: settings.uiTheme,
    sourceLang: settings.sourceLang,
    targetLang: settings.targetLang,
    providerId: settings.defaultProviderId,
    providerName: provider?.name ?? settings.defaultProviderId,
    providerConfigured: provider ? isProviderConfigured(provider) : false,
    displayMode: settings.displayMode,
    dynamicTranslation: settings.dynamicTranslation,
    showFloatingWidget: settings.showFloatingWidget,
    cacheEnabled: settings.cacheEnabled,
    excludedDomains: [...settings.excludedDomains],
  }
}

export function createPublicRuntimeSettings(settings: AppSettings): PublicRuntimeSettings {
  const provider = settings.providers[settings.defaultProviderId]
  return {
    sourceLang: settings.sourceLang,
    targetLang: settings.targetLang,
    providerId: settings.defaultProviderId,
    model: provider?.values.model || provider?.presetId || settings.defaultProviderId,
    promptVersion: DEFAULT_PROMPT_VERSION,
    normalizeVersion: NORMALIZE_VERSION,
    displayMode: settings.displayMode,
    translationPosition: settings.translationPosition,
    dynamicTranslation: settings.dynamicTranslation,
    showFloatingWidget: settings.showFloatingWidget,
    cacheEnabled: settings.cacheEnabled,
    translationConcurrency: settings.translationConcurrency,
    excludedDomains: [...settings.excludedDomains],
  }
}

function isUiLanguage(value: unknown): value is UiLanguagePreference {
  return value === 'auto' || value === 'en' || value === 'zh-Hans'
}

function isUiTheme(value: unknown): value is UiThemePreference {
  return value === 'system' || value === 'light' || value === 'dark'
}

function isDisplayMode(value: unknown): value is PageDisplayMode {
  return value === 'original' || value === 'bilingual' || value === 'translation-only'
}

function isTranslationPosition(value: unknown): value is TranslationPosition {
  return value === 'after' || value === 'before'
}

function clampInteger(value: unknown, min: number, max: number, fallback: number): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.max(min, Math.min(max, Math.round(parsed)))
}
