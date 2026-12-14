import type { BlockBinding, PageDisplayMode, TranslationBlock } from '../types'
import { applyDisplayMode } from './display-mode'
import {
  defaultStrategyRegistry,
  findSafeBlockAncestor,
  markGeneratedNode,
  type InsertionResult,
  type StrategyRegistry,
} from './strategies'

export * from './display-mode'
export * from './floating-pill'
export * from './strategies'

const STYLE_ELEMENT_ID = 'lingoflow-injected-styles'

const RENDERER_STYLES = `
.lingoflow-translation {
  color: inherit;
  opacity: 0.92;
}
.lingoflow-translation-block {
  display: block;
  margin: 0.35em 0 0.7em;
  padding-left: 0.75em;
  border-left: 2px solid currentColor;
  border-left-color: color-mix(in srgb, currentColor 28%, transparent);
  line-height: 1.65;
  overflow-wrap: anywhere;
  max-width: 100%;
}
.lingoflow-translation-inline {
  display: inline;
  opacity: 0.9;
}
.lingoflow-translation-table-cell[data-lingoflow-mode="bilingual"] {
  contain: inline-size;
}
.lingoflow-loading {
  opacity: 0.6;
  font-style: italic;
}
.lingoflow-error {
  color: #b91c1c;
  opacity: 0.9;
  font-size: 0.92em;
}
.lingoflow-partial-group {
  display: block;
  margin: 0.35em 0 0.7em;
  padding-left: 0.75em;
  border-left: 2px solid #2563eb;
}
.lingoflow-partial-item {
  display: block;
  margin: 0.2em 0;
  line-height: 1.6;
}
`

const CONTAINER_INSERTION_TAGS = new Set(['li', 'td', 'th', 'figcaption'])

function ensureRendererStyles(doc: Document, root: Document | ShadowRoot = doc): void {
  const existing = root.getElementById?.(STYLE_ELEMENT_ID)
  if (existing) return

  const style = doc.createElement('style')
  style.id = STYLE_ELEMENT_ID
  style.dataset.lingoflowGenerated = 'true'
  style.textContent = RENDERER_STYLES

  if (root.nodeType === 9) {
    const targetDoc = root as Document
    ;(targetDoc.head ?? targetDoc.documentElement)?.appendChild(style)
  } else {
    root.appendChild(style)
  }
}

function insertStatusElement(target: HTMLElement, element: HTMLElement): void {
  const tag = target.tagName.toLowerCase()
  if (CONTAINER_INSERTION_TAGS.has(tag)) {
    if (tag === 'li') {
      const nestedList = Array.from(target.children).find(child => {
        const childTag = child.tagName.toLowerCase()
        return childTag === 'ul' || childTag === 'ol'
      })
      if (nestedList) {
        target.insertBefore(element, nestedList)
        return
      }
    }
    target.appendChild(element)
    return
  }
  target.insertAdjacentElement('afterend', element)
}

type RenderedRecord = {
  block: TranslationBlock
  binding: BlockBinding
  result: InsertionResult
}

export class PageRenderer {
  private readonly rendered = new Map<string, RenderedRecord>()
  private readonly loadingNodes = new Map<string, HTMLElement>()
  private displayMode: PageDisplayMode = 'bilingual'

  constructor(
    private readonly doc: Document = document,
    private readonly registry: StrategyRegistry = defaultStrategyRegistry,
  ) {}

  ensureStyles(root: Document | ShadowRoot = this.doc): void {
    ensureRendererStyles(this.doc, root)
  }

  getDisplayMode(): PageDisplayMode {
    return this.displayMode
  }

  renderLoading(block: TranslationBlock, binding: BlockBinding): void {
    if (this.displayMode === 'original') return
    if (!binding.carrierElement.isConnected) return
    this.ensureStyles(binding.shadowRoot ?? this.doc)
    this.removeLoading(block.id)
    if (this.rendered.has(block.id)) return

    const placeholder = this.doc.createElement('div')
    placeholder.className = 'lingoflow-translation lingoflow-translation-block lingoflow-loading'
    placeholder.textContent = '…'
    markGeneratedNode(placeholder, block.id)

    const target = findSafeBlockAncestor(binding.carrierElement)
    insertStatusElement(target, placeholder)
    this.loadingNodes.set(block.id, placeholder)
  }

  removeLoading(blockId: string): void {
    const node = this.loadingNodes.get(blockId)
    if (node) {
      node.remove()
      this.loadingNodes.delete(blockId)
    }
  }

  clearAllLoading(): void {
    for (const node of this.loadingNodes.values()) {
      node.remove()
    }
    this.loadingNodes.clear()
  }

  renderSuccess(block: TranslationBlock, binding: BlockBinding, translatedText: string, targetLang?: string): boolean {
    this.removeLoading(block.id)
    if (!binding.carrierElement.isConnected) return false
    this.ensureStyles(binding.shadowRoot ?? this.doc)

    // Remove previous rendered translation for same block if re-translating
    this.revertBlock(block.id)

    const updatedBlock: TranslationBlock = {
      ...block,
      translatedText,
      targetLang: targetLang ?? block.targetLang,
      status: 'success',
    }
    const strategy = this.registry.resolve(updatedBlock, binding, this.displayMode)
    if (!strategy) return false

    const plan = strategy.plan(updatedBlock, binding, this.displayMode)
    const result = strategy.apply(plan)
    this.rendered.set(block.id, { block: updatedBlock, binding, result })
    return true
  }

  renderError(block: TranslationBlock, binding: BlockBinding, message: string): void {
    this.removeLoading(block.id)
    if (!binding.carrierElement.isConnected) return
    this.ensureStyles(binding.shadowRoot ?? this.doc)

    const existing = this.rendered.get(block.id)
    if (existing) {
      this.revertBlock(block.id)
    }

    const errNode = this.doc.createElement('div')
    errNode.className = 'lingoflow-translation lingoflow-translation-block lingoflow-error'
    errNode.textContent = message
    markGeneratedNode(errNode, block.id)

    const target = findSafeBlockAncestor(binding.carrierElement)
    insertStatusElement(target, errNode)
    this.rendered.set(block.id, {
      block: { ...block, status: 'error', error: message },
      binding,
      result: {
        blockId: block.id,
        insertedNodes: [errNode],
        hiddenSourceNodes: [],
      },
    })
  }

  runWithViewportAnchor<T>(mutate: () => T, affectedElements?: HTMLElement[]): T {
    return withViewportAnchor(this.doc, mutate, affectedElements)
  }

  setDisplayMode(mode: PageDisplayMode): void {
    this.displayMode = mode
    withViewportAnchor(this.doc, () => {
      for (const record of this.rendered.values()) {
        if (!record.binding.carrierElement.isConnected) continue
        const { hiddenSourceNodes } = applyDisplayMode({
          mode,
          sourceNodes: [record.binding.carrierElement],
          insertedNodes: record.result.insertedNodes,
        })
        record.result.hiddenSourceNodes = hiddenSourceNodes
      }
    })
  }

  revertBlock(blockId: string): void {
    this.removeLoading(blockId)
    const existing = this.rendered.get(blockId)
    if (!existing) return
    const strategy = this.registry.get(existing.block.meta.insertion)
    if (strategy) {
      strategy.revert(existing.result)
    } else {
      for (const node of existing.result.insertedNodes) {
        node.parentNode?.removeChild(node)
      }
    }
    this.rendered.delete(blockId)
  }

  clear(): void {
    this.clearAllLoading()
    for (const blockId of [...this.rendered.keys()]) {
      this.revertBlock(blockId)
    }
    clearPartialTranslations(this.doc)
    // Also clean any stray block-id markers
    this.doc.querySelectorAll<HTMLElement>('[data-lingoflow-block-id]').forEach(el => {
      delete el.dataset.lingoflowBlockId
    })
  }

  renderedCount(): number {
    return this.rendered.size
  }
}

export type PartialTranslationRenderInput = {
  id: string
  sourceKey: string
  sourceElement: HTMLElement
  sourceOrder: number
  state: 'loading' | 'success' | 'error'
  translatedText?: string
  targetLang?: string
}

export function renderPartialTranslation(input: PartialTranslationRenderInput): HTMLElement {
  const doc = input.sourceElement.ownerDocument
  const rootNode = input.sourceElement.getRootNode()
  const styleRoot = rootNode instanceof ShadowRoot ? rootNode : doc
  ensureRendererStyles(doc, styleRoot)

  const hostTarget = findSafeBlockAncestor(input.sourceElement)
  const insertInside = CONTAINER_INSERTION_TAGS.has(hostTarget.tagName.toLowerCase())

  let group: HTMLElement | null = insertInside
    ? hostTarget.querySelector<HTMLElement>(
        `:scope > [data-lingoflow-partial-translation-group="${CSS.escape(input.sourceKey)}"]`,
      )
    : (hostTarget.nextElementSibling as HTMLElement | null)

  if (!group || group.dataset.lingoflowPartialTranslationGroup !== input.sourceKey) {
    group = doc.createElement('div')
    group.className = 'lingoflow-partial-group notranslate'
    group.dataset.lingoflowPartialTranslationGroup = input.sourceKey
    group.dataset.lingoflowGenerated = 'true'
    group.setAttribute('translate', 'no')
    insertStatusElement(hostTarget, group)
  }

  let item = group.querySelector<HTMLElement>(`[data-lingoflow-partial-translation="${CSS.escape(input.id)}"]`)
  if (!item) {
    item = doc.createElement('div')
    item.className = 'lingoflow-partial-item lingoflow-translation notranslate'
    item.dataset.lingoflowPartialTranslation = input.id
    item.dataset.lingoflowTranslation = input.id
    item.dataset.lingoflowGenerated = 'true'
    item.dataset.lingoflowOrder = String(input.sourceOrder)
    item.setAttribute('translate', 'no')

    const siblings = Array.from(group.children) as HTMLElement[]
    const insertBefore = siblings.find(el => Number(el.dataset.lingoflowOrder ?? 0) > input.sourceOrder)
    if (insertBefore) group.insertBefore(item, insertBefore)
    else group.appendChild(item)
  }

  item.dataset.lingoflowPartialState = input.state
  item.classList.toggle('lingoflow-loading', input.state === 'loading')
  item.classList.toggle('lingoflow-error', input.state === 'error')
  if (input.targetLang) item.lang = input.targetLang
  item.textContent = input.state === 'loading' ? '…' : (input.translatedText ?? '')

  return item
}

export function clearPartialTranslations(doc: Document = document): void {
  doc.querySelectorAll('[data-lingoflow-partial-translation-group]').forEach(el => el.remove())
}

function withViewportAnchor<T>(
  doc: Document,
  mutate: () => T,
  affectedElements?: HTMLElement[],
): T {
  const view = doc.defaultView
  if (
    !view ||
    typeof doc.elementFromPoint !== 'function' ||
    typeof view.scrollBy !== 'function' ||
    (view.scrollY ?? 0) <= 0
  ) {
    return mutate()
  }

  const width = view.innerWidth || 0
  const height = view.innerHeight || 0
  if (width <= 0 || height <= 0) return mutate()

  // Skip layout anchoring if all mutated elements are strictly below the viewport
  if (affectedElements && affectedElements.length > 0) {
    const anyAtOrAboveViewport = affectedElements.some(el => {
      if (!el.isConnected || typeof el.getBoundingClientRect !== 'function') return false
      return el.getBoundingClientRect().top <= height
    })
    if (!anyAtOrAboveViewport) {
      return mutate()
    }
  }

  let anchor: Element | null = null
  for (const ratio of [0.5, 0.33, 0.66]) {
    const hit = doc.elementFromPoint(Math.floor(width / 2), Math.floor(height * ratio))
    if (hit && !(hit instanceof HTMLElement && hit.dataset.lingoflowGenerated === 'true')) {
      anchor = hit
      break
    }
  }

  if (!anchor || typeof anchor.getBoundingClientRect !== 'function') {
    return mutate()
  }

  const beforeRect = anchor.getBoundingClientRect()
  if (beforeRect.height === 0 && beforeRect.width === 0) {
    return mutate()
  }

  const result = mutate()
  if (anchor.isConnected) {
    const afterRect = anchor.getBoundingClientRect()
    // If anchor was hidden (e.g. switching to translation-only), skip compensation to avoid jumping to top=0
    if (afterRect.height > 0 || afterRect.width > 0) {
      const delta = afterRect.top - beforeRect.top
      if (Math.abs(delta) > 0.5) {
        view.scrollBy({ top: delta, behavior: 'instant' })
      }
    }
  }
  return result
}
