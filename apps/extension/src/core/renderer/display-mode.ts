import type { PageDisplayMode } from '../types'

const HIDDEN_ATTR = 'data-lingoflow-source-hidden'
const PREV_DISPLAY_ATTR = 'data-lingoflow-prev-display'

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
      // Only hide if the source node does not contain any inserted translation node
      const containsInserted = input.insertedNodes.some(n => source.contains(n))
      if (containsInserted) continue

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
    if (!node.hasAttribute(HIDDEN_ATTR)) continue
    const prevDisplay = node.getAttribute(PREV_DISPLAY_ATTR) ?? ''
    node.style.display = prevDisplay
    node.removeAttribute(HIDDEN_ATTR)
    node.removeAttribute(PREV_DISPLAY_ATTR)
  }
}

export function isSourceHidden(node: HTMLElement): boolean {
  return node.hasAttribute(HIDDEN_ATTR)
}
