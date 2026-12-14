<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { DEFAULT_SETTINGS, isDomainExcluded, normalizeDomain } from '../../src/core/settings'
import {
  getDomain,
  getLanguageLabel,
  getTargetLanguageOptions,
  resolveUiLocale,
  sendChromeMessage,
  sendTabMessage,
  t,
  type MessageKey,
} from '../../src/core/shared'
import type {
  AppSettings,
  PageDisplayMode,
  PageTranslationStatus,
  SettingsSummary,
  UiLocale,
} from '../../src/core/types'
import { hasRuntimeApi } from '../../src/provider-access'
import LfButton from '../../src/ui/LfButton.vue'
import {
  formatPopupStatusText,
  formatPrimaryActionLabel,
  isTranslatableUrl,
  resolvePopupPrimaryAction,
} from './popup-state'

const summary = ref<SettingsSummary>({
  uiLanguage: DEFAULT_SETTINGS.uiLanguage,
  uiTheme: DEFAULT_SETTINGS.uiTheme,
  sourceLang: DEFAULT_SETTINGS.sourceLang,
  targetLang: DEFAULT_SETTINGS.targetLang,
  providerId: DEFAULT_SETTINGS.defaultProviderId,
  providerName: 'Google Translate Free',
  providerConfigured: true,
  displayMode: DEFAULT_SETTINGS.displayMode,
  dynamicTranslation: DEFAULT_SETTINGS.dynamicTranslation,
  showFloatingWidget: DEFAULT_SETTINGS.showFloatingWidget,
  cacheEnabled: DEFAULT_SETTINGS.cacheEnabled,
  excludedDomains: [],
})

const pageStatus = ref<PageTranslationStatus | null>(null)
const selectedTargetLang = ref(DEFAULT_SETTINGS.targetLang)
const targetManuallyChanged = ref(false)
const activeTabId = ref<number | undefined>()
const activeTabUrl = ref<string | undefined>()
const busy = ref(false)
const siteCacheCleared = ref(false)
let pollTimer: ReturnType<typeof setInterval> | undefined

const locale = computed<UiLocale>(() => {
  if (summary.value.uiLanguage === 'en' || summary.value.uiLanguage === 'zh-Hans') {
    return summary.value.uiLanguage
  }
  return resolveUiLocale(globalThis.navigator?.language)
})

const activeDomain = computed(() => (activeTabUrl.value ? getDomain(activeTabUrl.value) : ''))
const pageSupported = computed(() => !activeTabUrl.value || isTranslatableUrl(activeTabUrl.value))
const isExcluded = computed(() =>
  activeDomain.value ? isDomainExcluded(activeDomain.value, summary.value.excludedDomains) : false,
)
const isTranslating = computed(() => pageStatus.value?.status === 'translating')
const hasTranslations = computed(
  () => Boolean(pageStatus.value && pageStatus.value.status !== 'idle'),
)
const activeDisplayMode = computed<PageDisplayMode>(
  () => pageStatus.value?.displayMode ?? summary.value.displayMode,
)
const primaryAction = computed(() =>
  resolvePopupPrimaryAction(pageStatus.value, selectedTargetLang.value),
)
const primaryButtonLabel = computed(() =>
  formatPrimaryActionLabel(primaryAction.value, selectedTargetLang.value, locale.value),
)
const statusText = computed(() =>
  formatPopupStatusText(pageStatus.value, isExcluded.value, pageSupported.value, locale.value),
)
const targetOptions = computed(() =>
  getTargetLanguageOptions().map(option => ({
    code: option.code,
    label: getLanguageLabel(option.code, locale.value),
  })),
)

function copy(key: MessageKey, params?: Record<string, string | number>): string {
  return t(locale.value, key, params)
}

function applyTheme(theme: SettingsSummary['uiTheme']): void {
  const root = document.documentElement
  root.classList.remove('dark', 'light')
  if (theme === 'dark' || theme === 'light') {
    root.classList.add(theme)
  }
}

async function loadState(): Promise<void> {
  if (!hasRuntimeApi()) return

  try {
    const loaded = await sendChromeMessage<SettingsSummary>({ type: 'settings/getSummary' })
    summary.value = loaded
    applyTheme(loaded.uiTheme)
    if (!targetManuallyChanged.value) {
      selectedTargetLang.value = loaded.targetLang
    }
  } catch {
    // Keep defaults in preview mode
  }

  await syncActiveTab()
}

async function resolveTargetTab(): Promise<chrome.tabs.Tab | undefined> {
  const [active] = await chrome.tabs.query({ active: true, currentWindow: true })
  if (active && isTranslatableUrl(active.url)) {
    return active
  }
  if (active?.url?.startsWith('chrome-extension://')) {
    const tabs = await chrome.tabs.query({ currentWindow: true })
    const translatable = tabs.filter(tab => tab.id !== undefined && isTranslatableUrl(tab.url))
    if (translatable.length > 0) {
      return translatable[translatable.length - 1]
    }
  }
  return active
}

async function syncActiveTab(): Promise<void> {
  try {
    const tab = await resolveTargetTab()
    activeTabId.value = tab?.id
    activeTabUrl.value = tab?.url
    if (tab?.id !== undefined && isTranslatableUrl(tab.url)) {
      await refreshPageStatus(tab.id)
    } else {
      pageStatus.value = null
    }
  } catch {
    // Tabs API unavailable in standalone preview
  }
}

async function refreshPageStatus(tabId: number): Promise<void> {
  try {
    const status = await sendTabMessage<PageTranslationStatus>(tabId, { type: 'page/status' })
    pageStatus.value = status
    if (status.status !== 'idle' && !targetManuallyChanged.value) {
      selectedTargetLang.value = status.targetLang
    }
  } catch {
    // Content script not yet injected on this tab
  }
}

async function ensureContentScript(tabId: number): Promise<void> {
  try {
    await sendTabMessage<PageTranslationStatus>(tabId, { type: 'page/status' })
  } catch {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ['lingoflow-content.js'],
    })
  }
}

async function handlePrimaryAction(): Promise<void> {
  if (busy.value) return
  if (!hasRuntimeApi() || activeTabId.value === undefined) return

  const tabId = activeTabId.value
  const action = primaryAction.value
  busy.value = true

  try {
    await ensureContentScript(tabId)
    if (action === 'stop') {
      pageStatus.value = await sendTabMessage<PageTranslationStatus>(tabId, {
        type: 'page/cancelTranslation',
      })
      return
    }
    if (action === 'retry') {
      await sendTabMessage<PageTranslationStatus>(tabId, { type: 'page/retryFailed' })
      window.close()
      return
    }

    await sendTabMessage<PageTranslationStatus>(tabId, {
      type: 'page/startTranslation',
      payload: {
        targetLang: selectedTargetLang.value,
        displayMode: activeDisplayMode.value,
      },
    })
    window.close()
  } catch {
    await refreshPageStatus(tabId)
  } finally {
    busy.value = false
  }
}

async function handleDisplayMode(mode: PageDisplayMode): Promise<void> {
  summary.value = { ...summary.value, displayMode: mode }
  if (!hasRuntimeApi() || activeTabId.value === undefined || !hasTranslations.value) return
  try {
    pageStatus.value = await sendTabMessage<PageTranslationStatus>(activeTabId.value, {
      type: 'page/setDisplayMode',
      payload: { mode },
    })
  } catch {
    // Ignore if content script inactive
  }
}

async function handleDynamicToggle(event: Event): Promise<void> {
  const enabled = (event.target as HTMLInputElement).checked
  summary.value = { ...summary.value, dynamicTranslation: enabled }
  if (!hasRuntimeApi() || activeTabId.value === undefined || !hasTranslations.value) return
  try {
    pageStatus.value = await sendTabMessage<PageTranslationStatus>(activeTabId.value, {
      type: 'page/setDynamicTranslation',
      payload: { enabled },
    })
  } catch {
    // Ignore
  }
}

async function handleToggleExcludeSite(): Promise<void> {
  if (!hasRuntimeApi() || !activeDomain.value) return
  try {
    const fullSettings = await sendChromeMessage<AppSettings>({ type: 'settings/get' })
    const domain = normalizeDomain(activeDomain.value)
    const nextExcluded = isExcluded.value
      ? fullSettings.excludedDomains.filter(item => !isDomainExcluded(domain, [item]))
      : [...fullSettings.excludedDomains, domain]

    const saved = await sendChromeMessage<AppSettings>({
      type: 'settings/save',
      payload: { settings: { ...fullSettings, excludedDomains: nextExcluded } },
    })
    summary.value = { ...summary.value, excludedDomains: saved.excludedDomains }

    if (isExcluded.value && activeTabId.value !== undefined && hasTranslations.value) {
      pageStatus.value = await sendTabMessage<PageTranslationStatus>(activeTabId.value, {
        type: 'page/clear',
      })
    }
  } catch {
    // Ignore
  }
}

async function handleClearTranslation(): Promise<void> {
  if (!hasRuntimeApi() || activeTabId.value === undefined) return
  try {
    pageStatus.value = await sendTabMessage<PageTranslationStatus>(activeTabId.value, {
      type: 'page/clear',
    })
  } catch {
    // Ignore
  }
}

async function handleClearSiteCache(): Promise<void> {
  if (!hasRuntimeApi() || !activeDomain.value) return
  try {
    await sendChromeMessage({
      type: 'translation-cache/clear',
      payload: { domain: activeDomain.value },
    })
    siteCacheCleared.value = true
    setTimeout(() => {
      siteCacheCleared.value = false
    }, 2000)
  } catch {
    // Ignore
  }
}

function openSettings(): void {
  if (typeof globalThis.chrome?.runtime?.openOptionsPage === 'function') {
    void chrome.runtime.openOptionsPage()
    return
  }
  window.location.href = '/options.html'
}

function onTargetChange(event: Event): void {
  targetManuallyChanged.value = true
  selectedTargetLang.value = (event.target as HTMLSelectElement).value
}

const handleTabActivated = () => {
  void syncActiveTab()
}

onMounted(() => {
  void loadState()
  if (typeof globalThis.chrome?.tabs?.onActivated?.addListener === 'function') {
    chrome.tabs.onActivated.addListener(handleTabActivated)
  }
  pollTimer = setInterval(() => {
    if (activeTabId.value !== undefined && pageStatus.value?.status === 'translating') {
      void refreshPageStatus(activeTabId.value)
    }
  }, 500)
})

onUnmounted(() => {
  if (pollTimer) clearInterval(pollTimer)
  if (typeof globalThis.chrome?.tabs?.onActivated?.removeListener === 'function') {
    chrome.tabs.onActivated.removeListener(handleTabActivated)
  }
})
</script>

<template>
  <main class="popup">
    <header class="popup__header">
      <div class="popup__brand">
        <h1>{{ copy('app.name') }}</h1>
        <p class="status">{{ statusText }}</p>
      </div>
      <lf-button variant="ghost" :label="copy('common.settings')" @click="openSettings" />
    </header>

    <section v-if="!summary.providerConfigured" class="popup__notice">
      <p>{{ copy('popup.providerMissing') }}</p>
      <lf-button variant="primary" :label="copy('popup.openSettings')" @click="openSettings" />
    </section>

    <section v-else class="popup__body">
      <p class="popup__hint">
        {{
          summary.sourceLang === 'auto'
            ? copy('popup.autoDetect')
            : getLanguageLabel(summary.sourceLang, locale)
        }}
      </p>

      <label class="popup__field">
        <span>{{ copy('popup.targetLanguage') }}</span>
        <select
          :aria-label="copy('popup.targetLanguage')"
          :value="selectedTargetLang"
          :disabled="isTranslating"
          @change="onTargetChange"
        >
          <option v-for="option in targetOptions" :key="option.code" :value="option.code">
            {{ option.label }}
          </option>
        </select>
      </label>

      <div class="popup__actions">
        <lf-button
          class="popup__primary-btn"
          :variant="primaryAction === 'stop' ? 'danger' : 'primary'"
          :label="primaryButtonLabel"
          :disabled="busy || !pageSupported || isExcluded"
          @click="handlePrimaryAction"
        />
      </div>

      <p
        v-if="pageStatus && pageStatus.totalBlocks > 0"
        class="result-summary"
      >
        {{ copy('popup.progress', { translated: pageStatus.translatedBlocks, total: pageStatus.totalBlocks }) }}
      </p>

      <div v-if="hasTranslations" class="popup__modes" role="group" :aria-label="copy('popup.displayMode')">
        <button
          type="button"
          class="mode-btn"
          :aria-pressed="activeDisplayMode === 'bilingual'"
          @click="handleDisplayMode('bilingual')"
        >
          {{ copy('popup.mode.bilingual') }}
        </button>
        <button
          type="button"
          class="mode-btn"
          :aria-pressed="activeDisplayMode === 'translation-only'"
          @click="handleDisplayMode('translation-only')"
        >
          {{ copy('popup.mode.translationOnly') }}
        </button>
        <button
          type="button"
          class="mode-btn"
          :aria-pressed="activeDisplayMode === 'original'"
          @click="handleDisplayMode('original')"
        >
          {{ copy('popup.mode.original') }}
        </button>
      </div>

      <div v-if="hasTranslations" class="popup__secondary">
        <label class="popup__toggle">
          <input
            type="checkbox"
            :checked="pageStatus?.dynamicTranslation ?? summary.dynamicTranslation"
            @change="handleDynamicToggle"
          />
          <span>{{ copy('popup.dynamicTranslation') }}</span>
        </label>

        <div class="popup__footer-actions">
          <lf-button variant="ghost" :label="copy('popup.clear')" @click="handleClearTranslation" />
          <lf-button
            v-if="activeDomain && summary.cacheEnabled"
            variant="ghost"
            :label="siteCacheCleared ? copy('options.data.cacheCleared') : copy('popup.clearSiteCache')"
            @click="handleClearSiteCache"
          />
        </div>
      </div>

      <div v-if="activeDomain && pageSupported" class="popup__site">
        <button type="button" class="link-btn" @click="handleToggleExcludeSite">
          {{ isExcluded ? copy('popup.includeSite', { domain: activeDomain }) : copy('popup.excludeSite', { domain: activeDomain }) }}
        </button>
      </div>
    </section>
  </main>
</template>

<style scoped>
.popup {
  box-sizing: border-box;
  width: min(340px, 100vw);
  padding: 16px;
  background: var(--lf-paper);
  color: var(--lf-ink);
  font-family: var(--lf-font-sans);
}

.popup__header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 12px;
  padding-bottom: 12px;
  border-bottom: 1px solid var(--lf-rule);
}

.popup__brand h1 {
  margin: 0;
  font-family: var(--lf-font-serif);
  font-size: 18px;
  font-weight: 600;
}

.status {
  margin: 4px 0 0;
  color: var(--lf-muted);
  font-size: 12px;
}

.popup__body,
.popup__notice {
  display: grid;
  gap: 12px;
  margin-top: 14px;
}

.popup__hint {
  margin: 0;
  color: var(--lf-muted);
  font-size: 12px;
}

.popup__field {
  display: grid;
  gap: 6px;
  font-size: 12px;
  color: var(--lf-muted);
}

.popup__field select {
  width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--lf-rule);
  border-radius: var(--lf-radius-sm);
  background: var(--lf-paper);
  color: var(--lf-ink);
  font: inherit;
  font-size: 13px;
}

.popup__actions {
  display: flex;
  width: 100%;
}

.popup__primary-btn {
  width: 100%;
}

.result-summary {
  margin: 0;
  color: var(--lf-muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.popup__modes {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 3px;
  border: 1px solid var(--lf-rule);
  border-radius: var(--lf-radius-sm);
  background: color-mix(in srgb, var(--lf-margin) 55%, var(--lf-paper));
}

.mode-btn {
  border: 0;
  border-radius: calc(var(--lf-radius-sm) - 2px);
  padding: 6px 8px;
  background: transparent;
  color: var(--lf-ink);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}

.mode-btn[aria-pressed="true"] {
  background: var(--lf-accent);
  color: #ffffff;
  font-weight: 600;
}

.popup__secondary {
  display: grid;
  gap: 10px;
  padding-top: 8px;
  border-top: 1px solid var(--lf-rule);
}

.popup__toggle {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 12px;
  color: var(--lf-ink);
  cursor: pointer;
}

.popup__footer-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
}

.popup__site {
  padding-top: 6px;
  border-top: 1px solid var(--lf-rule);
}

.link-btn {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--lf-muted);
  font: inherit;
  font-size: 12px;
  text-decoration: underline;
  cursor: pointer;
}

.link-btn:hover {
  color: var(--lf-ink);
}
</style>
