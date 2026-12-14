export type UiLocale = 'en' | 'zh-Hans'
export type UiLanguagePreference = 'auto' | UiLocale
export type UiThemePreference = 'system' | 'light' | 'dark'
export type PageDisplayMode = 'original' | 'bilingual' | 'translation-only'
export type TranslationPosition = 'after' | 'before'

export type BlockType =
  | 'heading'
  | 'paragraph'
  | 'list'
  | 'quote'
  | 'table'
  | 'caption'
  | 'description'

export type TranslationInsertion =
  | 'after-block'
  | 'inside-container'
  | 'before-nested-structure'
  | 'linebreak-inside'
  | 'inline-inside'

export type InlineTokenType = 'code' | 'link' | 'keyboard' | 'reference'

export type InlineToken = {
  id: string
  type: InlineTokenType
  text: string
}

export type BlockBinding = {
  blockId: string
  commonAncestor: HTMLElement
  carrierElement: HTMLElement
  sourceNodes: Node[]
  shadowRoot?: ShadowRoot
}

export type BlockMeta = {
  blockType: BlockType
  insertion: TranslationInsertion
  translationPosition: TranslationPosition
  tagName: string
  ruleId: string
  inViewport?: boolean
}

export type TranslationBlock = {
  id: string
  sourceText: string
  requestText: string
  normalizedText: string
  textHash: string
  inlineTokens: InlineToken[]
  meta: BlockMeta
  targetLang?: string
  translatedText?: string
  status: 'idle' | 'loading' | 'success' | 'error'
  error?: string
}

export type ProviderPresetField = {
  key: string
  label: string
  type: 'text' | 'password' | 'url'
  required?: boolean
  placeholder?: string
  defaultValue?: string
}

export type ProviderPreset = {
  id: string
  name: string
  fields: ProviderPresetField[]
  allowCustom?: boolean
}

export type ProviderConfig = {
  id: string
  presetId: string
  name: string
  values: Record<string, string>
}

export type LanguageOption = {
  code: string
  englishName: string
  nativeName: string
  simplifiedChineseName: string
  supportsSource: boolean
  supportsTarget: boolean
}

export type AppSettings = {
  version: number
  uiLanguage: UiLanguagePreference
  uiTheme: UiThemePreference
  sourceLang: string
  targetLang: string
  defaultProviderId: string
  fallbackProviderId: string
  providers: Record<string, ProviderConfig>
  displayMode: PageDisplayMode
  translationPosition: TranslationPosition
  dynamicTranslation: boolean
  showFloatingWidget: boolean
  cacheEnabled: boolean
  cacheMaxEntries: number
  translationConcurrency: number
  excludedDomains: string[]
}

export type SettingsSummary = {
  uiLanguage: UiLanguagePreference
  uiTheme: UiThemePreference
  sourceLang: string
  targetLang: string
  providerId: string
  providerName: string
  providerConfigured: boolean
  displayMode: PageDisplayMode
  dynamicTranslation: boolean
  showFloatingWidget: boolean
  cacheEnabled: boolean
  excludedDomains: string[]
}

export type PublicRuntimeSettings = {
  sourceLang: string
  targetLang: string
  providerId: string
  model: string
  promptVersion: string
  normalizeVersion: string
  displayMode: PageDisplayMode
  translationPosition: TranslationPosition
  dynamicTranslation: boolean
  showFloatingWidget: boolean
  cacheEnabled: boolean
  translationConcurrency: number
  excludedDomains: string[]
}

export type TranslationTask = {
  id: string
  blockId: string
  sourceText: string
  requestText: string
  normalizedText: string
  textHash: string
  inlineTokens: InlineToken[]
  sourceLang: string
  targetLang: string
  providerId: string
  model: string
  promptVersion: string
  normalizeVersion: string
  cacheKey: string
  pageUrl: string
  domain: string
}

export type TranslationError = {
  code:
    | 'provider_not_configured'
    | 'auth_error'
    | 'rate_limit'
    | 'timeout'
    | 'network_error'
    | 'invalid_response'
    | 'aborted'
    | 'unknown'
  message: string
  retryable: boolean
  status?: number
}

export type TranslationResult =
  | {
      taskId: string
      blockId: string
      status: 'success'
      translatedText: string
      detectedSourceLang?: string
      providerId: string
      fromCache: boolean
    }
  | {
      taskId: string
      blockId: string
      status: 'failed'
      error: TranslationError
      providerId: string
      fromCache: false
    }

export type CacheEntry = {
  cacheKey: string
  domain: string
  sourceLang: string
  targetLang: string
  providerId: string
  model: string
  translatedText: string
  createdAt: number
  lastAccessedAt: number
}

export type CacheStats = {
  totalEntries: number
  byDomain: Record<string, number>
}

export type ProviderConnectionMessageCode =
  | 'connection_success'
  | 'provider_not_configured'
  | 'auth_failed'
  | 'rate_limited'
  | 'network_error'
  | 'invalid_response'
  | 'connection_failed'

export type ProviderConnectionResult = {
  ok: boolean
  providerId: string
  latencyMs: number
  messageCode: ProviderConnectionMessageCode
  detail?: string
}

export type PageTranslationStatusValue =
  | 'idle'
  | 'translating'
  | 'done'
  | 'partial'
  | 'failed'
  | 'cancelled'

export type PageTranslationStatus = {
  status: PageTranslationStatusValue
  sessionId?: string
  url: string
  domain: string
  targetLang: string
  displayMode: PageDisplayMode
  dynamicTranslation: boolean
  excluded: boolean
  totalBlocks: number
  translatedBlocks: number
  failedBlocks: number
  retryableBlocks: number
  cancelledBlocks: number
  cacheHits: number
  lastError?: string
}

export type BuiltInSiteRule = {
  id: string
  name: string
  hosts: string[]
  contentRoots?: string[]
  excludeSelectors?: string[]
  translatableSelectors?: string[]
}

export type MessageResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: { code: string; message: string } }

export type ExtensionMessage =
  | { type: 'settings/get' }
  | { type: 'settings/getSummary' }
  | { type: 'settings/getRuntime' }
  | { type: 'settings/save'; payload: { settings: AppSettings } }
  | { type: 'provider/test'; payload: { provider: ProviderConfig } }
  | { type: 'translation-cache/resolve'; payload: { tasks: TranslationTask[] } }
  | { type: 'translation-cache/stats' }
  | { type: 'translation-cache/clear'; payload?: { domain?: string } }
  | {
      type: 'translation/translateBatch'
      payload: { tasks: TranslationTask[]; sessionId?: string }
    }
  | { type: 'translation/cancelSession'; payload: { sessionId: string } }
  | { type: 'page/translate'; payload?: { targetLang?: string; displayMode?: PageDisplayMode } }
  | { type: 'page/startTranslation'; payload?: { targetLang?: string; displayMode?: PageDisplayMode } }
  | { type: 'page/cancelTranslation' }
  | { type: 'page/retryFailed' }
  | { type: 'page/clear' }
  | { type: 'page/clearCache' }
  | { type: 'page/status' }
  | { type: 'page/setDisplayMode'; payload: { mode: PageDisplayMode } }
  | { type: 'page/setDynamicTranslation'; payload: { enabled: boolean } }
  | { type: 'page/translateHoveredText' }
