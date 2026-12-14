<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { BUILT_IN_PRESETS } from '../core/providers'
import { isProviderConfigured, sendChromeMessage, t, type MessageKey } from '../core/shared'
import type {
  AppSettings,
  ProviderConnectionMessageCode,
  ProviderConnectionResult,
  UiLocale,
} from '../core/types'
import { getProviderEndpoint, hasRuntimeApi, requestProviderOriginAccess } from '../provider-access'
import LfButton from './LfButton.vue'
import LfFormField from './LfFormField.vue'
import { advanceDestructiveConfirmation } from './destructive-confirmation'

const props = withDefaults(defineProps<{
  modelValue: AppSettings
  locale: UiLocale
  showFallback?: boolean
  showPerformance?: boolean
}>(), {
  showFallback: true,
  showPerformance: true,
})

const emit = defineEmits<{
  'update:modelValue': [settings: AppSettings]
  'connection-tested': [result: ProviderConnectionResult]
}>()

const testingConnection = ref(false)
const connectionResult = ref<ProviderConnectionResult>()
const showAddProviderMenu = ref(false)
const showCustomProviderForm = ref(false)
const customProviderName = ref('')
const customProviderBaseUrl = ref('')
const customProviderApiKey = ref('')
const customProviderModel = ref('')
const pendingRemoveProviderId = ref<string | null>(null)
let removeProviderConfirmationTimer: ReturnType<typeof setTimeout> | undefined
const reasoningEffortOptions = ['auto', 'none', 'minimal', 'low', 'medium', 'high'] as const

const activeProvider = computed(() =>
  props.modelValue.providers[props.modelValue.defaultProviderId],
)
const activePreset = computed(() =>
  BUILT_IN_PRESETS.find(item => item.id === activeProvider.value?.presetId),
)
const activeProviderFields = computed(() => activePreset.value?.fields ?? [])
const selectedProviderConfigured = computed(() =>
  activeProvider.value ? isProviderConfigured(activeProvider.value) : false,
)
const isOpenAICompatibleProvider = computed(() =>
  activeProvider.value?.presetId === 'openai-compatible',
)
const availablePresets = computed(() =>
  BUILT_IN_PRESETS.filter(preset => !(preset.id in props.modelValue.providers)),
)
const fallbackProviderOptions = computed(() => [
  { value: '', label: copy('options.none') },
  ...Object.entries(props.modelValue.providers)
    .filter(([id]) => id !== props.modelValue.defaultProviderId)
    .map(([id, config]) => ({ value: id, label: config.name })),
])
const connectionMessage = computed(() => {
  if (!connectionResult.value) return ''
  if (connectionResult.value.detail === 'permission_denied') {
    return copy('options.provider.permissionDenied')
  }
  return copy(connectionCopyKey(connectionResult.value.messageCode))
})
const providerGuide = computed(() => {
  const presetId = activeProvider.value?.presetId
  if (presetId === 'google-free-translate') return localCopy('googleGuide')
  if (presetId === 'azure-translator') return localCopy('azureGuide')
  return localCopy('openAIGuide')
})

watch(() => props.modelValue.defaultProviderId, () => {
  connectionResult.value = undefined
  pendingRemoveProviderId.value = null
})

onUnmounted(() => {
  if (removeProviderConfirmationTimer) clearTimeout(removeProviderConfirmationTimer)
})

function copy(key: MessageKey): string {
  return t(props.locale, key)
}

function localCopy(key: keyof typeof LOCAL_COPY.en): string {
  return LOCAL_COPY[props.locale][key]
}

function commit(update: (settings: AppSettings) => void): void {
  const settings = cloneJson(props.modelValue)
  update(settings)
  if (settings.fallbackProviderId === settings.defaultProviderId) {
    settings.fallbackProviderId = ''
  }
  emit('update:modelValue', settings)
  connectionResult.value = undefined
}

function setDefaultProvider(id: string): void {
  commit(settings => {
    settings.defaultProviderId = id
  })
}

function updateProviderValue(key: string, value: string): void {
  commit(settings => {
    settings.providers[settings.defaultProviderId].values[key] = value
  })
}

function addProvider(presetId: string): void {
  const preset = BUILT_IN_PRESETS.find(item => item.id === presetId)
  if (!preset) return
  const defaultValues: Record<string, string> = {}
  for (const field of preset.fields) {
    if (field.defaultValue) defaultValues[field.key] = field.defaultValue
  }
  if (presetId === 'openai-compatible') {
    defaultValues.reasoningEffort = 'auto'
    defaultValues.disableThinking = 'false'
  }
  commit(settings => {
    settings.providers[presetId] = {
      id: presetId,
      presetId,
      name: preset.name,
      values: defaultValues,
    }
    settings.defaultProviderId = presetId
  })
  showAddProviderMenu.value = false
}

function removeProvider(id: string): void {
  if (Object.keys(props.modelValue.providers).length <= 1) return
  commit(settings => {
    delete settings.providers[id]
    if (settings.defaultProviderId === id) {
      settings.defaultProviderId = Object.keys(settings.providers)[0] ?? ''
    }
    if (settings.fallbackProviderId === id) settings.fallbackProviderId = ''
  })
}

function requestRemoveProvider(id: string): void {
  const next = advanceDestructiveConfirmation(pendingRemoveProviderId.value, id)
  pendingRemoveProviderId.value = next.pendingId
  if (removeProviderConfirmationTimer) clearTimeout(removeProviderConfirmationTimer)

  if (next.confirmed) {
    removeProvider(id)
    return
  }

  removeProviderConfirmationTimer = setTimeout(() => {
    if (pendingRemoveProviderId.value === id) pendingRemoveProviderId.value = null
  }, 5000)
}

function openCustomProviderForm(): void {
  showAddProviderMenu.value = false
  showCustomProviderForm.value = true
  customProviderName.value = ''
  customProviderBaseUrl.value = 'http://localhost:11434/v1'
  customProviderApiKey.value = ''
  customProviderModel.value = 'gpt-4o-mini'
}

function confirmCustomProvider(): void {
  const name = customProviderName.value.trim()
  const baseUrl = customProviderBaseUrl.value.trim()
  const model = customProviderModel.value.trim()
  if (!name || !baseUrl || !model) return
  const id = `custom-${Date.now()}`
  commit(settings => {
    settings.providers[id] = {
      id,
      presetId: 'openai-compatible',
      name,
      values: {
        baseUrl,
        apiKey: customProviderApiKey.value.trim(),
        model,
        reasoningEffort: 'auto',
        disableThinking: 'false',
      },
    }
    settings.defaultProviderId = id
  })
  showCustomProviderForm.value = false
}

async function testConnection(): Promise<void> {
  const provider = activeProvider.value
  if (!provider) return
  testingConnection.value = true
  connectionResult.value = undefined
  try {
    if (!isProviderConfigured(provider) || !hasRuntimeApi()) {
      connectionResult.value = {
        ok: false,
        providerId: provider.id,
        latencyMs: 0,
        messageCode: 'provider_not_configured',
      }
    } else if (!(await requestProviderOriginAccess(getProviderEndpoint(provider)))) {
      connectionResult.value = {
        ok: false,
        providerId: provider.id,
        latencyMs: 0,
        messageCode: 'network_error',
        detail: 'permission_denied',
      }
    } else {
      connectionResult.value = await sendChromeMessage<ProviderConnectionResult>({
        type: 'provider/test',
        payload: { provider: cloneJson(provider) },
      })
    }
  } catch {
    connectionResult.value = {
      ok: false,
      providerId: provider.id,
      latencyMs: 0,
      messageCode: 'connection_failed',
    }
  } finally {
    testingConnection.value = false
    if (connectionResult.value) emit('connection-tested', connectionResult.value)
  }
}

function connectionCopyKey(code: ProviderConnectionMessageCode): MessageKey {
  const keys: Record<ProviderConnectionMessageCode, MessageKey> = {
    connection_success: 'options.provider.conn.connection_success',
    provider_not_configured: 'options.provider.conn.provider_not_configured',
    auth_failed: 'options.provider.conn.auth_failed',
    rate_limited: 'options.provider.conn.rate_limited',
    network_error: 'options.provider.conn.network_error',
    invalid_response: 'options.provider.conn.invalid_response',
    connection_failed: 'options.provider.conn.connection_failed',
  }
  return keys[code]
}

function reasoningLabel(effort: typeof reasoningEffortOptions[number]): string {
  const labels = props.locale === 'zh-Hans'
    ? { auto: '自动', none: '关闭', minimal: '极低', low: '低', medium: '中', high: '高' }
    : { auto: 'Auto', none: 'None', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High' }
  return labels[effort]
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

const LOCAL_COPY = {
  en: {
    guide: 'Before you connect',
    googleGuide: 'Ready immediately. No API key or extra website permission is required. Use a dedicated service when privacy or higher accuracy is important.',
    azureGuide: 'Enter the Translator endpoint, subscription key, and resource region. LingoFlow asks for access only to the endpoint origin you configure.',
    openAIGuide: 'Works with OpenAI, DeepSeek, Qwen, Ollama, or LM Studio. Confirm the Base URL includes /v1 and choose a chat completions model.',
    optional: 'Optional',
    customOpenAI: 'Custom OpenAI-compatible',
    customName: 'Name',
    reasoningEffort: 'Reasoning effort',
    disableThinking: 'Disable thinking',
    concurrencyDesc: 'Parallel translation batches sent simultaneously (1–8).',
  },
  'zh-Hans': {
    guide: '连接前说明',
    googleGuide: '免配置开箱即用，无需 API Key 或额外网站权限。如对隐私或译文质量要求更高，可切换为 OpenAI 兼容模型。',
    azureGuide: '填写 Translator Endpoint、订阅密钥和资源区域。LingoFlow 仅请求访问所配置地址的来源。',
    openAIGuide: '兼容 OpenAI、DeepSeek、Qwen、Ollama、LM Studio 等服务。确认 Base URL 包含 /v1 并选择支持对话补全的模型。',
    optional: '可选',
    customOpenAI: '自定义 OpenAI 兼容服务',
    customName: '名称',
    reasoningEffort: '推理强度',
    disableThinking: '关闭思考模式',
    concurrencyDesc: '同时并发请求的翻译批次数（1–8）。',
  },
} as const
</script>

<template>
  <div class="provider-configuration">
    <div class="section-heading">
      <h2>{{ copy('options.provider.heading') }}</h2>
      <span class="status-mark" :data-ready="selectedProviderConfigured">
        {{ selectedProviderConfigured ? '✓' : '!' }}
      </span>
    </div>
    <p class="section-intro">
      {{ selectedProviderConfigured ? copy('common.configured') : copy('common.notConfigured') }}
    </p>

    <div class="provider-guide">
      <strong>{{ localCopy('guide') }}</strong>
      <p>{{ providerGuide }}</p>
    </div>

    <div class="form-grid">
      <lf-form-field
        :label="copy('options.provider.default')"
        type="select"
        :model-value="modelValue.defaultProviderId"
        :options="Object.entries(modelValue.providers).map(([id, provider]) => ({ value: id, label: provider.name }))"
        @update:model-value="setDefaultProvider(String($event))"
      />
      <lf-form-field
        v-if="showFallback"
        :label="copy('options.provider.fallback')"
        type="select"
        :model-value="modelValue.fallbackProviderId"
        :options="fallbackProviderOptions"
        @update:model-value="commit(settings => settings.fallbackProviderId = String($event))"
      />
    </div>

    <div v-if="activeProviderFields.length" class="form-divider"></div>
    <div v-if="activeProvider" class="provider-fields">
      <lf-form-field
        v-for="field in activeProviderFields"
        :key="field.key"
        :label="field.label"
        :type="field.type"
        :placeholder="field.placeholder"
        :model-value="activeProvider.values[field.key] ?? ''"
        @update:model-value="updateProviderValue(field.key, String($event))"
      />
    </div>

    <template v-if="activeProvider && isOpenAICompatibleProvider">
      <div class="form-divider"></div>
      <div class="provider-speed-controls">
        <lf-form-field
          :label="localCopy('reasoningEffort')"
          type="select"
          :model-value="activeProvider.values.reasoningEffort ?? 'auto'"
          :options="reasoningEffortOptions.map(item => ({ value: item, label: reasoningLabel(item) }))"
          @update:model-value="updateProviderValue('reasoningEffort', String($event))"
        />
        <lf-form-field
          :label="localCopy('disableThinking')"
          type="checkbox"
          :model-value="activeProvider.values.disableThinking === 'true'"
          @update:model-value="updateProviderValue('disableThinking', String($event))"
        />
      </div>
    </template>

    <div class="form-divider"></div>
    <div class="provider-actions">
      <lf-button
        v-if="Object.keys(modelValue.providers).length > 1"
        :variant="pendingRemoveProviderId === modelValue.defaultProviderId ? 'danger-confirm' : 'danger'"
        :label="pendingRemoveProviderId === modelValue.defaultProviderId ? copy('common.confirmRemove') : copy('common.remove')"
        @click="requestRemoveProvider(modelValue.defaultProviderId)"
      />
      <div class="add-provider-area">
        <lf-button
          variant="ghost"
          :label="copy('options.provider.addProvider')"
          @click="showAddProviderMenu = !showAddProviderMenu"
        />
        <div v-if="showAddProviderMenu" class="add-provider-menu">
          <button
            v-for="preset in availablePresets"
            :key="preset.id"
            class="menu-item"
            type="button"
            @click="addProvider(preset.id)"
          >
            {{ preset.name }}
          </button>
          <button class="menu-item" type="button" @click="openCustomProviderForm">
            {{ localCopy('customOpenAI') }}
          </button>
        </div>
      </div>
    </div>

    <div v-if="showCustomProviderForm" class="custom-provider-form">
      <h3>{{ localCopy('customOpenAI') }}</h3>
      <div class="form-grid">
        <lf-form-field
          :label="localCopy('customName')"
          v-model="customProviderName"
          placeholder="Ollama, LM Studio, DeepSeek…"
        />
        <lf-form-field label="Base URL" type="url" v-model="customProviderBaseUrl" placeholder="http://localhost:11434/v1" />
        <lf-form-field label="API Key" type="password" v-model="customProviderApiKey" :placeholder="localCopy('optional')" />
        <lf-form-field label="Model" v-model="customProviderModel" placeholder="qwen3" />
      </div>
      <div class="custom-provider-actions">
        <lf-button variant="ghost" :label="copy('common.cancel')" @click="showCustomProviderForm = false" />
        <lf-button
          variant="primary"
          :label="copy('options.provider.addProvider')"
          :disabled="!customProviderName.trim() || !customProviderBaseUrl.trim() || !customProviderModel.trim()"
          @click="confirmCustomProvider"
        />
      </div>
    </div>

    <div class="form-divider"></div>
    <div class="connection-test">
      <div>
        <strong>{{ copy('options.provider.test') }}</strong>
        <p>{{ copy('options.provider.testHint') }}</p>
      </div>
      <lf-button
        variant="test"
        :label="testingConnection ? copy('options.provider.testing') : copy('options.provider.test')"
        :disabled="testingConnection"
        @click="testConnection"
      />
      <p
        v-if="connectionResult"
        class="connection-result"
        :data-success="connectionResult.ok"
        aria-live="polite"
      >
        {{ connectionResult.ok ? '✓' : '!' }} {{ connectionMessage }}
      </p>
    </div>

    <template v-if="showPerformance">
      <div class="form-divider"></div>
      <div class="settings-group settings-group--compact">
        <div class="settings-group__intro">
          <h3>{{ copy('options.provider.concurrency') }}</h3>
          <p>{{ localCopy('concurrencyDesc') }}</p>
        </div>
        <div class="form-grid form-grid--single">
          <lf-form-field
            :label="copy('options.provider.concurrencyLabel')"
            type="number"
            :model-value="modelValue.translationConcurrency"
            :min="1"
            :max="8"
            :step="1"
            @update:model-value="commit(settings => settings.translationConcurrency = Number($event))"
          />
        </div>
      </div>
    </template>
  </div>
</template>

<style scoped>
.section-heading,
.provider-actions,
.connection-test {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.section-heading h2 {
  margin: 0;
}

.status-mark {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border: 1px solid var(--lf-rule);
  border-radius: 50%;
  background: color-mix(in srgb, var(--lf-danger) 6%, var(--lf-paper));
  color: var(--lf-danger, #a33a2b);
}

.status-mark[data-ready="true"] {
  background: color-mix(in srgb, var(--lf-success) 7%, var(--lf-paper));
  color: var(--lf-success, #357a52);
}

.section-intro,
.provider-guide p,
.connection-test p,
.settings-group__intro p {
  color: var(--lf-muted);
  line-height: 1.55;
}

.provider-guide {
  margin: 20px 0;
  border: 1px solid color-mix(in srgb, var(--lf-accent) 14%, var(--lf-rule));
  border-radius: var(--lf-radius);
  padding: 14px 16px;
  background: color-mix(in srgb, var(--lf-accent) 5%, var(--lf-paper));
}

.provider-guide p {
  margin: 5px 0 0;
}

.form-grid,
.provider-fields,
.provider-speed-controls {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
}

.form-grid--single {
  grid-template-columns: minmax(0, 320px);
}

.form-divider {
  margin: 24px 0;
  border-top: 1px solid var(--lf-rule);
}

.add-provider-area {
  position: relative;
}

.add-provider-menu {
  position: absolute;
  z-index: 10;
  top: calc(100% + 6px);
  right: 0;
  min-width: 220px;
  padding: 6px;
  border: 1px solid var(--lf-rule);
  border-radius: var(--lf-radius);
  background: var(--lf-paper);
  box-shadow: 0 14px 34px rgb(23 32 51 / 14%);
}

.menu-item {
  display: block;
  width: 100%;
  border: 0;
  background: transparent;
  color: var(--lf-ink);
  cursor: pointer;
  border-radius: var(--lf-radius-sm);
  padding: 9px 10px;
  text-align: left;
}

.menu-item:hover,
.menu-item:focus-visible {
  background: color-mix(in srgb, var(--lf-accent) 9%, var(--lf-paper));
}

.custom-provider-form {
  margin-top: 20px;
  padding: 18px;
  border: 1px solid var(--lf-rule);
  border-radius: var(--lf-radius);
  background: color-mix(in srgb, var(--lf-margin) 42%, var(--lf-paper));
}

.custom-provider-form h3 {
  margin-top: 0;
}

.custom-provider-actions {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 16px;
}

.connection-test {
  align-items: flex-start;
  flex-wrap: wrap;
}

.connection-test p {
  margin: 5px 0 0;
}

.connection-result {
  width: 100%;
  color: var(--lf-danger, #a33a2b) !important;
}

.connection-result[data-success="true"] {
  color: var(--lf-success, #357a52) !important;
}

.settings-group__intro h3 {
  margin: 0;
}

@media (max-width: 720px) {
  .form-grid,
  .provider-fields,
  .provider-speed-controls {
    grid-template-columns: 1fr;
  }

  .provider-actions,
  .connection-test {
    align-items: stretch;
    flex-direction: column;
  }
}
</style>
