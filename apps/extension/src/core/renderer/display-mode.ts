import type { PageDisplayMode } from '../types'

const HIDDEN_ATTR = 'data-lingoflow-source-hidden'
const PREV_DISPLAY_ATTR = 'data-lingoflow-prev-display'
const SLOT_ATTR = 'data-lingoflow-source-slot'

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
    if (!node.hasAttribute(HIDDEN_ATTR)) continue
    const prevDisplay = node.getAttribute(PREV_DISPLAY_ATTR) ?? ''
    node.style.display = prevDisplay
    node.removeAttribute(HIDDEN_ATTR)
    node.removeAttribute(PREV_DISPLAY_ATTR)
  }
}

export function isSourceHidden(node: HTMLElement): boolean {
  return node.hasAttribute(HIDDEN_ATTR) || !!node.querySelector(`[${SLOT_ATTR}="true"]`)
}

/**
 * Hides direct non-generated source children inside container elements (li/td/th/figcaption)
 * by parking them in the unslotted Light DOM of a closed ShadowRoot span.
 * Original DOM nodes and textContent remain intact for SPA frameworks while visually hidden.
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
    if (child instanceof HTMLElement) {
      if (child.dataset.lingoflowGenerated === 'true') continue
      const tag = child.tagName.toLowerCase()
      // Preserve nested lists intact inside <li>
      if (tag === 'ul' || tag === 'ol') continue
    }
    if (child.nodeType === Node.TEXT_NODE && !(child.textContent ?? '').trim()) continue

    const slotHost = doc.createElement('span')
    slotHost.setAttribute(SLOT_ATTR, 'true')
    slotHost.dataset.lingoflowGenerated = 'true'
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

  if (wrappedAny) {
    container.setAttribute(HIDDEN_ATTR, 'true')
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
