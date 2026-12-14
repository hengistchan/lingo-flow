import { getTargetLanguageOptions, isProviderConfigured, NORMALIZE_VERSION, resolveSupportedLanguage } from './shared'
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

type LegacySettingsShape = Partial<AppSettings> & {
  interfaceLocale?: unknown
  maxCacheItems?: unknown
  renderMode?: unknown
}

function resolveTargetLanguage(code: unknown, fallback: string): string {
  if (typeof code !== 'string') return fallback
  const resolved = resolveSupportedLanguage(code, fallback)
  const validTargets = new Set(getTargetLanguageOptions().map(option => option.code))
  return validTargets.has(resolved) ? resolved : fallback
}

function resolveLegacyDisplayMode(rawDisplayMode: unknown, rawRenderMode: unknown): PageDisplayMode {
  if (isDisplayMode(rawDisplayMode)) return rawDisplayMode
  if (rawRenderMode === 'replace' || rawRenderMode === 'translation-only') return 'translation-only'
  if (rawRenderMode === 'original') return 'original'
  if (rawRenderMode === 'bilingual') return 'bilingual'
  return DEFAULT_SETTINGS.displayMode
}

export function migrateSettings(raw: unknown): AppSettings {
  const input = (raw && typeof raw === 'object' ? raw : {}) as LegacySettingsShape
  const defaults = createDefaultProviders()
  const mergedProviders: Record<string, ProviderConfig> = {}

  const rawProviders = (
    input.providers && typeof input.providers === 'object' ? input.providers : {}
  ) as Record<string, Record<string, unknown>>

  const legacyFlatIds = new Set<string>()
  const rawAzure = rawProviders.azure
  const rawOpenAi = rawProviders.openai
  const isV1Flat = (entry: Record<string, unknown> | undefined): entry is Record<string, unknown> =>
    Boolean(entry && typeof entry === 'object' && !('values' in entry))

  for (const [id, preset] of Object.entries(defaults)) {
    const existing = rawProviders[id] as Partial<ProviderConfig> | undefined
    mergedProviders[id] = existing
      ? {
          id,
          presetId: existing.presetId || preset.presetId,
          name: existing.name || preset.name,
          values: { ...preset.values, ...(existing.values ?? {}) },
        }
      : { ...preset, values: { ...preset.values } }
  }

  if (isV1Flat(rawAzure)) {
    legacyFlatIds.add('azure')
    mergedProviders['azure-translator'] = {
      ...mergedProviders['azure-translator'],
      values: {
        ...mergedProviders['azure-translator'].values,
        ...(typeof rawAzure.endpoint === 'string' ? { endpoint: rawAzure.endpoint } : {}),
        ...(typeof rawAzure.key === 'string' ? { key: rawAzure.key } : {}),
        ...(typeof rawAzure.region === 'string' ? { region: rawAzure.region } : {}),
      },
    }
  }
  if (isV1Flat(rawOpenAi)) {
    legacyFlatIds.add('openai')
    mergedProviders['openai-compatible'] = {
      ...mergedProviders['openai-compatible'],
      values: {
        ...mergedProviders['openai-compatible'].values,
        ...(typeof rawOpenAi.baseUrl === 'string' ? { baseUrl: rawOpenAi.baseUrl } : {}),
        ...(typeof rawOpenAi.apiKey === 'string' ? { apiKey: rawOpenAi.apiKey } : {}),
        ...(typeof rawOpenAi.model === 'string' ? { model: rawOpenAi.model } : {}),
      },
    }
  }

  for (const [id, rawConfig] of Object.entries(rawProviders)) {
    if (id in mergedProviders || legacyFlatIds.has(id) || !rawConfig || typeof rawConfig !== 'object') {
      continue
    }
    const config = rawConfig as Partial<ProviderConfig>
    mergedProviders[id] = {
      id,
      presetId: config.presetId || 'openai-compatible',
      name: config.name || id,
      values: { ...(config.values ?? {}) },
    }
  }

  const mappedDefaultProvider =
    input.defaultProviderId === 'azure'
      ? 'azure-translator'
      : input.defaultProviderId === 'openai'
        ? 'openai-compatible'
        : input.defaultProviderId

  const defaultProviderId =
    mappedDefaultProvider && mappedDefaultProvider in mergedProviders
      ? mappedDefaultProvider
      : DEFAULT_SETTINGS.defaultProviderId

  const mappedFallbackProvider =
    input.fallbackProviderId === 'azure'
      ? 'azure-translator'
      : input.fallbackProviderId === 'openai'
        ? 'openai-compatible'
        : input.fallbackProviderId

  const fallbackProviderId =
    mappedFallbackProvider &&
    mappedFallbackProvider !== defaultProviderId &&
    mappedFallbackProvider in mergedProviders
      ? mappedFallbackProvider
      : ''

  const excludedDomains = Array.isArray(input.excludedDomains)
    ? [...new Set(input.excludedDomains.map(normalizeDomain).filter(Boolean))]
    : []

  const rawUiLanguage = input.uiLanguage ?? input.interfaceLocale
  const rawCacheMax = input.cacheMaxEntries ?? input.maxCacheItems

  return {
    version: CURRENT_SETTINGS_VERSION,
    uiLanguage: isUiLanguage(rawUiLanguage) ? rawUiLanguage : DEFAULT_SETTINGS.uiLanguage,
    uiTheme: isUiTheme(input.uiTheme) ? input.uiTheme : DEFAULT_SETTINGS.uiTheme,
    sourceLang: resolveSupportedLanguage(input.sourceLang ?? 'auto', 'auto'),
    targetLang: resolveTargetLanguage(input.targetLang ?? 'zh-Hans', 'zh-Hans'),
    defaultProviderId,
    fallbackProviderId,
    providers: mergedProviders,
    displayMode: resolveLegacyDisplayMode(input.displayMode, input.renderMode),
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
      rawCacheMax,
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
