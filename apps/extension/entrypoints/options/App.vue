<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { DEFAULT_SETTINGS, migrateSettings, normalizeDomain } from '../../src/core/settings'
import {
  getLanguageLabel,
  getSourceLanguageOptions,
  getTargetLanguageOptions,
  resolveUiLocale,
  sendChromeMessage,
  t,
  type MessageKey,
} from '../../src/core/shared'
import type { AppSettings, CacheStats, UiLocale } from '../../src/core/types'
import { getProviderEndpoint, hasRuntimeApi, requestProviderOriginAccess } from '../../src/provider-access'
import LfButton from '../../src/ui/LfButton.vue'
import LfFormField from '../../src/ui/LfFormField.vue'
import LfNavItem from '../../src/ui/LfNavItem.vue'
import ProviderConfiguration from '../../src/ui/ProviderConfiguration.vue'
import { advanceDestructiveConfirmation } from '../../src/ui/destructive-confirmation'
import ShortcutSetting from './ShortcutSetting.vue'

type SectionId = 'general' | 'provider' | 'data'

const activeSection = ref<SectionId>('general')
const draft = ref<AppSettings>(cloneSettings(DEFAULT_SETTINGS))
const savedSnapshot = ref(JSON.stringify(DEFAULT_SETTINGS))
const savedBanner = ref(false)
const saving = ref(false)
const cacheStats = ref<CacheStats>({ totalEntries: 0, byDomain: {} })
const cacheClearedBanner = ref(false)
const newExcludedDomain = ref('')
const pendingResetId = ref<string | null>(null)
let resetTimer: ReturnType<typeof setTimeout> | undefined

const locale = computed<UiLocale>(() => {
  if (draft.value.uiLanguage === 'en' || draft.value.uiLanguage === 'zh-Hans') {
    return draft.value.uiLanguage
  }
  return resolveUiLocale(globalThis.navigator?.language)
})

const hasUnsavedChanges = computed(() => JSON.stringify(draft.value) !== savedSnapshot.value)

const sourceLanguageOptions = computed(() =>
  getSourceLanguageOptions().map(option => ({
    value: option.code,
    label: getLanguageLabel(option.code, locale.value),
  })),
)

const targetLanguageOptions = computed(() =>
  getTargetLanguageOptions().map(option => ({
    value: option.code,
    label: getLanguageLabel(option.code, locale.value),
  })),
)

const displayModeOptions = computed(() => [
  { value: 'bilingual', label: copy('popup.mode.bilingual') },
  { value: 'translation-only', label: copy('popup.mode.translationOnly') },
  { value: 'original', label: copy('popup.mode.original') },
])

const uiLanguageOptions = computed(() => [
  { value: 'auto', label: copy('options.general.uiLanguageAuto') },
  { value: 'en', label: 'English' },
  { value: 'zh-Hans', label: '简体中文' },
])

const uiThemeOptions = computed(() => [
  { value: 'system', label: copy('options.general.themeSystem') },
  { value: 'light', label: copy('options.general.themeLight') },
  { value: 'dark', label: copy('options.general.themeDark') },
])

function copy(key: MessageKey, params?: Record<string, string | number>): string {
  return t(locale.value, key, params)
}

function applyTheme(theme: AppSettings['uiTheme']): void {
  const root = document.documentElement
  root.classList.remove('dark', 'light')
  if (theme === 'dark' || theme === 'light') {
    root.classList.add(theme)
  }
}

watch(
  () => draft.value.uiTheme,
  theme => applyTheme(theme),
  { immediate: true },
)

watch(
  draft,
  () => {
    if (hasUnsavedChanges.value) savedBanner.value = false
  },
  { deep: true },
)

watch(
  locale,
  () => {
    document.title = copy('options.title')
  },
  { immediate: true },
)

async function loadSettings(): Promise<void> {
  if (!hasRuntimeApi()) return
  try {
    const loaded = await sendChromeMessage<AppSettings>({ type: 'settings/get' })
    const normalized = migrateSettings(loaded)
    draft.value = cloneSettings(normalized)
    savedSnapshot.value = JSON.stringify(normalized)
  } catch {
    // Keep defaults in standalone preview
  }

  try {
    cacheStats.value = await sendChromeMessage<CacheStats>({ type: 'translation-cache/stats' })
  } catch {
    // Ignore
  }
}

async function saveSettings(): Promise<void> {
  saving.value = true
  try {
    const normalized = migrateSettings(draft.value)
    if (hasRuntimeApi()) {
      for (const providerId of [normalized.defaultProviderId, normalized.fallbackProviderId]) {
        const provider = providerId ? normalized.providers[providerId] : undefined
        const endpoint = provider ? getProviderEndpoint(provider) : ''
        if (endpoint) {
          await requestProviderOriginAccess(endpoint).catch(() => false)
        }
      }
      const saved = await sendChromeMessage<AppSettings>({
        type: 'settings/save',
        payload: { settings: normalized },
      })
      draft.value = cloneSettings(saved)
      savedSnapshot.value = JSON.stringify(saved)
    } else {
      draft.value = cloneSettings(normalized)
      savedSnapshot.value = JSON.stringify(normalized)
    }
    savedBanner.value = true
  } finally {
    saving.value = false
  }
}

function addExcludedDomain(): void {
  const domain = normalizeDomain(newExcludedDomain.value)
  if (!domain) return
  if (!draft.value.excludedDomains.includes(domain)) {
    draft.value.excludedDomains = [...draft.value.excludedDomains, domain]
  }
  newExcludedDomain.value = ''
}

function removeExcludedDomain(domain: string): void {
  draft.value.excludedDomains = draft.value.excludedDomains.filter(item => item !== domain)
}

async function clearAllCache(): Promise<void> {
  cacheClearedBanner.value = false
  if (hasRuntimeApi()) {
    await sendChromeMessage({ type: 'translation-cache/clear' })
    cacheStats.value = await sendChromeMessage<CacheStats>({ type: 'translation-cache/stats' })
  } else {
    cacheStats.value = { totalEntries: 0, byDomain: {} }
  }
  cacheClearedBanner.value = true
}

function requestResetDefaults(): void {
  const next = advanceDestructiveConfirmation(pendingResetId.value, 'reset')
  pendingResetId.value = next.pendingId
  if (resetTimer) clearTimeout(resetTimer)

  if (next.confirmed) {
    draft.value = cloneSettings(DEFAULT_SETTINGS)
    void saveSettings()
    return
  }

  resetTimer = setTimeout(() => {
    pendingResetId.value = null
  }, 5000)
}

function cloneSettings(settings: AppSettings): AppSettings {
  return JSON.parse(JSON.stringify(settings)) as AppSettings
}

onMounted(() => {
  void loadSettings()
})

onUnmounted(() => {
  if (resetTimer) clearTimeout(resetTimer)
})
</script>

<template>
  <div class="options-shell">
    <aside class="options-sidebar">
      <div class="options-brand">
        <h1>{{ copy('options.title') }}</h1>
      </div>
      <nav class="options-nav" aria-label="Settings sections">
        <lf-nav-item
          :label="copy('options.nav.general')"
          :active="activeSection === 'general'"
          @click="activeSection = 'general'"
        />
        <lf-nav-item
          :label="copy('options.nav.provider')"
          :active="activeSection === 'provider'"
          @click="activeSection = 'provider'"
        />
        <lf-nav-item
          :label="copy('options.nav.data')"
          :active="activeSection === 'data'"
          @click="activeSection = 'data'"
        />
      </nav>
    </aside>

    <main class="options-main">
      <section v-if="activeSection === 'general'" class="options-section">
        <header class="section-header">
          <h2>{{ copy('options.general.heading') }}</h2>
          <p>{{ copy('options.general.subtitle') }}</p>
        </header>

        <div class="form-grid">
          <lf-form-field
            :label="copy('options.general.uiLanguage')"
            type="select"
            :model-value="draft.uiLanguage"
            :options="uiLanguageOptions"
            @update:model-value="draft.uiLanguage = $event as AppSettings['uiLanguage']"
          />
          <lf-form-field
            :label="copy('options.general.uiTheme')"
            type="select"
            :model-value="draft.uiTheme"
            :options="uiThemeOptions"
            @update:model-value="draft.uiTheme = $event as AppSettings['uiTheme']"
          />
          <lf-form-field
            :label="copy('options.general.sourceLang')"
            type="select"
            :model-value="draft.sourceLang"
            :options="sourceLanguageOptions"
            @update:model-value="draft.sourceLang = String($event)"
          />
          <lf-form-field
            :label="copy('options.general.targetLang')"
            type="select"
            :model-value="draft.targetLang"
            :options="targetLanguageOptions"
            @update:model-value="draft.targetLang = String($event)"
          />
          <lf-form-field
            :label="copy('options.general.displayMode')"
            type="select"
            :model-value="draft.displayMode"
            :options="displayModeOptions"
            @update:model-value="draft.displayMode = $event as AppSettings['displayMode']"
          />
        </div>

        <div class="divider"></div>

        <div class="toggle-stack">
          <lf-form-field
            :label="copy('options.general.dynamicTranslation')"
            type="checkbox"
            :model-value="draft.dynamicTranslation"
            @update:model-value="draft.dynamicTranslation = Boolean($event)"
          />
          <lf-form-field
            :label="copy('options.general.showFloatingWidget')"
            type="checkbox"
            :model-value="draft.showFloatingWidget"
            @update:model-value="draft.showFloatingWidget = Boolean($event)"
          />
        </div>

        <div class="divider"></div>

        <shortcut-setting
          :title="copy('options.general.shortcutTitle')"
          :description="copy('options.general.shortcutDesc')"
          :shortcut-label="copy('options.general.shortcutLabel')"
          :manage-label="copy('options.general.shortcutManage')"
          :unassigned-label="copy('options.general.shortcutUnassigned')"
          :managed-by-browser-label="copy('options.general.shortcutOwned')"
          :open-failed-label="copy('options.general.shortcutOpenFailed')"
          fallback-shortcut="Alt+Shift+L"
        />
      </section>

      <section v-else-if="activeSection === 'provider'" class="options-section">
        <provider-configuration
          v-model="draft"
          :locale="locale"
          :show-fallback="true"
          :show-performance="true"
        />
      </section>

      <section v-else class="options-section">
        <header class="section-header">
          <h2>{{ copy('options.data.heading') }}</h2>
          <p>{{ copy('options.data.subtitle') }}</p>
        </header>

        <div class="data-card">
          <h3>{{ copy('options.data.excludedHeading') }}</h3>
          <p class="muted">{{ copy('options.data.excludedDesc') }}</p>
          <form class="inline-add" @submit.prevent="addExcludedDomain">
            <input
              v-model="newExcludedDomain"
              type="text"
              :placeholder="copy('options.data.excludedPlaceholder')"
              :aria-label="copy('options.data.excludedHeading')"
            />
            <lf-button variant="ghost" :label="copy('common.add')" type="submit" />
          </form>
          <p v-if="draft.excludedDomains.length === 0" class="muted">
            {{ copy('options.data.excludedEmpty') }}
          </p>
          <ul v-else class="domain-list">
            <li v-for="domain in draft.excludedDomains" :key="domain">
              <span>{{ domain }}</span>
              <lf-button
                variant="ghost"
                :label="copy('common.remove')"
                @click="removeExcludedDomain(domain)"
              />
            </li>
          </ul>
        </div>

        <div class="divider"></div>

        <div class="data-card">
          <h3>{{ copy('options.data.cacheHeading') }}</h3>
          <lf-form-field
            :label="copy('options.data.cacheEnabled')"
            type="checkbox"
            :model-value="draft.cacheEnabled"
            @update:model-value="draft.cacheEnabled = Boolean($event)"
          />
          <div class="form-grid form-grid--single">
            <lf-form-field
              :label="copy('options.data.cacheMaxEntries')"
              type="number"
              :model-value="draft.cacheMaxEntries"
              :disabled="!draft.cacheEnabled"
              :min="100"
              :max="500000"
              :step="100"
              @update:model-value="draft.cacheMaxEntries = Number($event)"
            />
          </div>
          <div class="cache-actions">
            <span class="muted">
              {{ copy('options.data.cacheCount', { count: cacheStats.totalEntries }) }}
            </span>
            <lf-button
              variant="ghost"
              :label="copy('options.data.clearAllCache')"
              @click="clearAllCache"
            />
          </div>
          <p v-if="cacheClearedBanner" class="saved-notice" aria-live="polite">
            {{ copy('options.data.cacheCleared') }}
          </p>
        </div>

        <div class="divider"></div>

        <div class="data-card">
          <h3>{{ copy('options.data.resetHeading') }}</h3>
          <p class="muted">{{ copy('options.data.resetDesc') }}</p>
          <lf-button
            :variant="pendingResetId === 'reset' ? 'danger-confirm' : 'danger'"
            :label="pendingResetId === 'reset' ? copy('common.confirmReset') : copy('common.reset')"
            @click="requestResetDefaults"
          />
        </div>
      </section>

      <footer class="options-footer">
        <lf-button
          variant="primary"
          :label="copy('common.save')"
          :disabled="!hasUnsavedChanges || saving"
          @click="saveSettings"
        />
        <span v-if="savedBanner" class="saved-notice" aria-live="polite">
          {{ copy('common.saved') }}
        </span>
      </footer>
    </main>
  </div>
</template>

<style scoped>
.options-shell {
  display: grid;
  grid-template-columns: 220px minmax(0, 1fr);
  min-height: 100vh;
  background: var(--lf-paper);
  color: var(--lf-ink);
  font-family: var(--lf-font-sans);
}

.options-sidebar {
  padding: 28px 18px;
  border-right: 1px solid var(--lf-rule);
  background: color-mix(in srgb, var(--lf-margin) 45%, var(--lf-paper));
}

.options-brand h1 {
  margin: 0 0 24px;
  font-family: var(--lf-font-serif);
  font-size: 18px;
  font-weight: 600;
}

.options-nav {
  display: grid;
  gap: 6px;
}

.options-main {
  max-width: 820px;
  padding: 32px 40px 64px;
}

.section-header h2 {
  margin: 0;
  font-family: var(--lf-font-serif);
  font-size: 22px;
  font-weight: 500;
}

.section-header p,
.muted {
  margin: 6px 0 0;
  color: var(--lf-muted);
  font-size: 13px;
  line-height: 1.55;
}

.form-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 18px;
  margin-top: 22px;
}

.form-grid--single {
  grid-template-columns: minmax(0, 280px);
}

.toggle-stack {
  display: grid;
  gap: 12px;
}

.divider {
  margin: 24px 0;
  border-top: 1px solid var(--lf-rule);
}

.data-card {
  display: grid;
  gap: 12px;
}

.data-card h3 {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}

.inline-add {
  display: flex;
  gap: 8px;
  max-width: 420px;
}

.inline-add input {
  flex: 1;
  padding: 8px 10px;
  border: 1px solid var(--lf-rule);
  border-radius: var(--lf-radius-sm);
  background: var(--lf-paper);
  color: var(--lf-ink);
  font: inherit;
  font-size: 13px;
}

.domain-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 6px;
  max-width: 420px;
}

.domain-list li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 6px 10px;
  border: 1px solid var(--lf-rule);
  border-radius: var(--lf-radius-sm);
  font-size: 13px;
}

.cache-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  max-width: 420px;
}

.options-footer {
  display: flex;
  align-items: center;
  gap: 14px;
  margin-top: 32px;
  padding-top: 20px;
  border-top: 1px solid var(--lf-rule);
}

.saved-notice {
  color: var(--lf-success, #357a52);
  font-size: 13px;
  font-weight: 500;
}

@media (max-width: 760px) {
  .options-shell {
    grid-template-columns: 1fr;
  }

  .options-sidebar {
    border-right: 0;
    border-bottom: 1px solid var(--lf-rule);
  }

  .options-main {
    padding: 24px 20px 48px;
  }

  .form-grid {
    grid-template-columns: 1fr;
  }
}
</style>
