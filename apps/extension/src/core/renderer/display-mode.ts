import type { PageDisplayMode } from '../types'

const HIDDEN_ATTR = 'data-lingoflow-source-hidden'
const PREV_DISPLAY_ATTR = 'data-lingoflow-prev-display'
const SLOT_ATTR = 'data-lingoflow-source-slot'

const SAFE_INLINE_SLOT_TAGS = new Set([
  'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'data', 'del', 'dfn',
  'em', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong',
  'sub', 'sup', 'time', 'u', 'var', 'wbr',
])

const UNSAFE_NESTED_SELECTOR =
  'ul, ol, table, div, section, article, iframe, video, audio, canvas, form, details, blockquote, pre'

export type ApplyDisplayModeInput = {
  mode: PageDisplayMode
  sourceNodes: HTMLElement[]
  insertedNodes: Node[]
}

export function applyDisplayMode(input: ApplyDisplayModeInput): {
  hiddenSourceNodes: HTMLElement[]
} {
  const showTranslation = input.mode !== 'original'
  const hideSource = input.mode === 'translation-only'

  for (const node of input.insertedNodes) {
    if (!(node instanceof HTMLElement)) continue
    node.dataset.lingoflowMode = input.mode
    node.style.display = showTranslation ? '' : 'none'
  }

  const hiddenSourceNodes: HTMLElement[] = []
  if (hideSource) {
    for (const source of input.sourceNodes) {
      if (!source.isConnected) continue
      const containsInserted = input.insertedNodes.some(n => source.contains(n))
      if (containsInserted) {
        if (hideContainerSourceWithClosedShadow(source, input.insertedNodes)) {
          hiddenSourceNodes.push(source)
        }
        continue
      }

      if (!source.hasAttribute(HIDDEN_ATTR)) {
        source.setAttribute(PREV_DISPLAY_ATTR, source.style.display)
        source.setAttribute(HIDDEN_ATTR, 'true')
      }
      source.style.display = 'none'
      hiddenSourceNodes.push(source)
    }
  } else {
    restoreSourceNodes(input.sourceNodes)
  }

  return { hiddenSourceNodes }
}

export function restoreSourceNodes(nodes: HTMLElement[]): void {
  for (const node of nodes) {
    unwrapClosedShadowSlots(node)
    if (node.hasAttribute(PREV_DISPLAY_ATTR)) {
      const prevDisplay = node.getAttribute(PREV_DISPLAY_ATTR) ?? ''
      node.style.display = prevDisplay
      node.removeAttribute(PREV_DISPLAY_ATTR)
    }
    node.removeAttribute(HIDDEN_ATTR)
  }
}

export function isSourceHidden(node: HTMLElement): boolean {
  return node.hasAttribute(HIDDEN_ATTR) || !!node.querySelector(`:scope > [${SLOT_ATTR}="true"]`)
}

/**
 * Hides safe direct source children (text nodes and pure inline elements) inside container elements
 * (li/td/th/figcaption) by parking them in the unslotted Light DOM of a closed ShadowRoot span.
 * Preserves nested lists, tables, block structures, and media elements untouched.
 */
function hideContainerSourceWithClosedShadow(container: HTMLElement, insertedNodes: Node[]): boolean {
  if (container.querySelector(`:scope > [${SLOT_ATTR}="true"]`)) {
    return true
  }
  const doc = container.ownerDocument
  const children = Array.from(container.childNodes)
  let wrappedAny = false

  for (const child of children) {
    if (insertedNodes.includes(child)) continue
    if (child.nodeType === Node.TEXT_NODE) {
      if (!(child.textContent ?? '').trim()) continue
    } else if (child instanceof HTMLElement) {
      if (child.dataset.lingoflowGenerated === 'true') continue
      if (child.getAttribute(SLOT_ATTR) === 'true') continue
      const tag = child.tagName.toLowerCase()
      if (!SAFE_INLINE_SLOT_TAGS.has(tag)) continue
      if (child.querySelector(UNSAFE_NESTED_SELECTOR)) continue
    } else {
      continue
    }

    const slotHost = doc.createElement('span')
    slotHost.setAttribute(SLOT_ATTR, 'true')
    slotHost.style.display = 'contents'

    try {
      slotHost.attachShadow({ mode: 'closed' })
    } catch {
      slotHost.style.display = 'none'
    }

    container.insertBefore(slotHost, child)
    slotHost.appendChild(child)
    wrappedAny = true
  }

  return wrappedAny
}

function unwrapClosedShadowSlots(container: HTMLElement): void {
  const slots = Array.from(container.children).filter(
    el => el instanceof HTMLElement && el.getAttribute(SLOT_ATTR) === 'true',
  )
  for (const slotHost of slots) {
    while (slotHost.firstChild) {
      container.insertBefore(slotHost.firstChild, slotHost)
    }
    slotHost.remove()
  }
}
