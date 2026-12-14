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
}
.lingoflow-translation-inline {
  display: inline;
  opacity: 0.9;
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
    const existing = root.getElementById?.(STYLE_ELEMENT_ID)
    if (existing) return

    const style = this.doc.createElement('style')
    style.id = STYLE_ELEMENT_ID
    style.dataset.lingoflowGenerated = 'true'
    style.textContent = RENDERER_STYLES

    if (root.nodeType === 9) {
      const doc = root as Document
      ;(doc.head ?? doc.documentElement)?.appendChild(style)
    } else {
      root.appendChild(style)
    }
  }

  getDisplayMode(): PageDisplayMode {
    return this.displayMode
  }

  renderLoading(block: TranslationBlock, binding: BlockBinding): void {
    if (!binding.carrierElement.isConnected) return
    this.ensureStyles(binding.shadowRoot ?? this.doc)
    this.removeLoading(block.id)
    if (this.rendered.has(block.id)) return

    const placeholder = this.doc.createElement('div')
    placeholder.className = 'lingoflow-translation lingoflow-translation-block lingoflow-loading'
    placeholder.textContent = '…'
    markGeneratedNode(placeholder, block.id)

    const target = findSafeBlockAncestor(binding.carrierElement)
    target.insertAdjacentElement('afterend', placeholder)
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
    target.insertAdjacentElement('afterend', errNode)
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

  setDisplayMode(mode: PageDisplayMode): void {
    this.displayMode = mode
    for (const record of this.rendered.values()) {
      if (!record.binding.carrierElement.isConnected) continue
      const { hiddenSourceNodes } = applyDisplayMode({
        mode,
        sourceNodes: [record.binding.carrierElement],
        insertedNodes: record.result.insertedNodes,
      })
      record.result.hiddenSourceNodes = hiddenSourceNodes
    }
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
  const hostTarget = findSafeBlockAncestor(input.sourceElement)

  let group = hostTarget.nextElementSibling as HTMLElement | null
  if (!group || group.dataset.lingoflowPartialTranslationGroup !== input.sourceKey) {
    group = doc.createElement('div')
    group.className = 'lingoflow-partial-group notranslate'
    group.dataset.lingoflowPartialTranslationGroup = input.sourceKey
    group.dataset.lingoflowGenerated = 'true'
    group.setAttribute('translate', 'no')
    hostTarget.insertAdjacentElement('afterend', group)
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
