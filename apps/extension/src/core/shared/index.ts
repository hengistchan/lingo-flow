import type { ExtensionMessage, InlineToken, MessageResponse, ProviderConfig } from '../types'

export const NORMALIZE_VERSION = 'v1'

export * from './i18n'
export * from './languages'

export function normalizeText(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim()
}

export async function sha256(input: string): Promise<string> {
  const data = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', data)

  return Array.from(new Uint8Array(digest))
    .map(byte => byte.toString(16).padStart(2, '0'))
    .join('')
}

export function getDomain(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}

export function findAllShadowRoots(root: Element | Document): ShadowRoot[] {
  const shadows: ShadowRoot[] = []
  const doc = root.nodeType === 9 ? (root as Document) : root.ownerDocument
  if (!doc) return shadows
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
  let node: Node | null = walker.currentNode
  while (node) {
    if (
      node instanceof Element &&
      node.shadowRoot &&
      !(node instanceof HTMLElement && node.dataset.lingoflowGenerated === 'true')
    ) {
      shadows.push(node.shadowRoot)
    }
    node = walker.nextNode()
  }
  return shadows
}

export function restoreInlineTokens(text: string, tokens: InlineToken[]): string {
  if (!tokens.length) return text

  const ordered = [...tokens].sort((a, b) => {
    const aIdx = Number(a.id.match(/(\d+)/)?.[1] ?? -1)
    const bIdx = Number(b.id.match(/(\d+)/)?.[1] ?? -1)
    return bIdx - aIdx
  })

  let output = text
  for (const token of ordered) {
    output = output.split(token.id).join(token.text)
    const fallbackIndex = token.id.match(/(\d+)/)?.[1]
    if (fallbackIndex !== undefined) {
      const relaxedPattern = new RegExp(
        `(?:(?:⟦|\\[\\[)\\s*)?LF\\s*:\\s*${fallbackIndex}(?!\\d)(?:\\s*(?:⟧|\\]\\]))?`,
        'g',
      )
      output = output.replace(relaxedPattern, () => token.text)
    }
  }
  return output
}

const PRESET_REQUIRED_FIELDS: Record<string, string[]> = {
  'azure-translator': ['endpoint', 'key', 'region'],
  'google-free-translate': [],
  'openai-compatible': ['baseUrl', 'apiKey', 'model'],
}

function isLoopbackUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl) return false
  try {
    const host = new URL(rawUrl.trim()).hostname.toLowerCase()
    return host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]'
  } catch {
    return false
  }
}

export function isProviderConfigured(config: ProviderConfig): boolean {
  if (config.presetId === 'openai-compatible') {
    const hasBaseUrl = (config.values.baseUrl || '').trim().length > 0
    const hasModel = (config.values.model || '').trim().length > 0
    if (!hasBaseUrl || !hasModel) return false
    const apiKeyOptional = config.id !== 'openai-compatible' || isLoopbackUrl(config.values.baseUrl)
    return apiKeyOptional || (config.values.apiKey || '').trim().length > 0
  }
  const required = config.presetId ? PRESET_REQUIRED_FIELDS[config.presetId] : undefined
  if (!required) return Object.values(config.values).some(v => v.trim())
  return required.every(field => (config.values[field] || '').trim().length > 0)
}

export async function sendChromeMessage<T>(message: ExtensionMessage): Promise<T> {
  const response = await chrome.runtime.sendMessage(message) as MessageResponse<T> | undefined
  if (!response?.ok) {
    throw new Error(response?.error?.message ?? 'LingoFlow message failed')
  }
  return response.data
}

export async function sendTabMessage<T>(tabId: number, message: ExtensionMessage): Promise<T> {
  const response = await chrome.tabs.sendMessage(tabId, message) as MessageResponse<T> | undefined
  if (!response?.ok) {
    throw new Error(response?.error?.message ?? 'LingoFlow page message failed')
  }
  return response.data
}
