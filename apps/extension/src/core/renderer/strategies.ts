import type {
  BlockBinding,
  PageDisplayMode,
  TranslationBlock,
  TranslationInsertion,
  TranslationPosition,
} from '../types'
import { applyDisplayMode, restoreSourceNodes } from './display-mode'

export type InsertionPlan = {
  blockId: string
  mode: PageDisplayMode
  target: HTMLElement
  translationElement: HTMLElement
  placement: TranslationInsertion
  position: TranslationPosition
  sourceNodesToHide: HTMLElement[]
}

export type InsertionResult = {
  blockId: string
  insertedNodes: Node[]
  hiddenSourceNodes: HTMLElement[]
}

export interface InsertionStrategy {
  readonly name: TranslationInsertion
  canApply(block: TranslationBlock, binding: BlockBinding, mode: PageDisplayMode): boolean
  plan(block: TranslationBlock, binding: BlockBinding, mode: PageDisplayMode): InsertionPlan
  apply(plan: InsertionPlan): InsertionResult
  revert(result: InsertionResult): void
}

const INSIDE_CONTAINER_TAGS = new Set(['li', 'td', 'th', 'figcaption'])
const BLOCK_TAGS = new Set([
  'address', 'article', 'aside', 'blockquote', 'dd', 'div', 'dl', 'dt',
  'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'header', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table',
  'tbody', 'td', 'tfoot', 'th', 'thead', 'tr', 'ul',
])

abstract class BaseInsertionStrategy implements InsertionStrategy {
  abstract readonly name: TranslationInsertion
  protected abstract readonly inlineTranslation: boolean
  abstract apply(plan: InsertionPlan): InsertionResult

  canApply(_block: TranslationBlock, binding: BlockBinding, _mode: PageDisplayMode): boolean {
    return binding.carrierElement.isConnected
  }

  plan(block: TranslationBlock, binding: BlockBinding, mode: PageDisplayMode): InsertionPlan {
    return {
      blockId: block.id,
      mode,
      target: binding.carrierElement,
      translationElement: createTranslationElement(
        block,
        binding.carrierElement.ownerDocument,
        this.inlineTranslation,
      ),
      placement: this.name,
      position: block.meta.translationPosition ?? 'after',
      sourceNodesToHide: getHideableSourceNodes(binding),
    }
  }

  revert(result: InsertionResult): void {
    for (const node of result.insertedNodes) {
      node.parentNode?.removeChild(node)
    }
    restoreSourceNodes(result.hiddenSourceNodes)
  }

  protected prepareTranslationElement(plan: InsertionPlan): HTMLElement {
    const translation = plan.translationElement
    translation.dataset.lingoflowTranslation = plan.blockId
    translation.dataset.lingoflowMode = plan.mode
    translation.dataset.lingoflowPosition = plan.placement
    markGeneratedNode(translation, plan.blockId)
    translation.classList.add('lingoflow-translation')
    translation.classList.toggle('lingoflow-translation-inline', this.inlineTranslation)
    translation.classList.toggle('lingoflow-translation-block', !this.inlineTranslation)
    if (!this.inlineTranslation && shouldContainInlineSize(plan.target)) {
      translation.classList.add('lingoflow-translation-inline-contain')
    }
    return translation
  }

  protected commit(plan: InsertionPlan, insertedNodes: Node[]): InsertionResult {
    const { hiddenSourceNodes } = applyDisplayMode({
      mode: plan.mode,
      sourceNodes: plan.sourceNodesToHide,
      insertedNodes,
    })
    return {
      blockId: plan.blockId,
      insertedNodes,
      hiddenSourceNodes,
    }
  }
}

export class LinebreakInsideStrategy extends BaseInsertionStrategy {
  readonly name = 'linebreak-inside' as const
  protected readonly inlineTranslation = true

  apply(plan: InsertionPlan): InsertionResult {
    const br = plan.target.ownerDocument.createElement('br')
    br.dataset.lingoflowTranslationBreak = plan.blockId
    markGeneratedNode(br, plan.blockId)
    const translation = this.prepareTranslationElement(plan)

    if (plan.position === 'before') {
      const first = plan.target.firstChild
      plan.target.insertBefore(translation, first)
      plan.target.insertBefore(br, first)
      return this.commit(plan, [translation, br])
    }

    plan.target.appendChild(br)
    plan.target.appendChild(translation)
    return this.commit(plan, [br, translation])
  }
}

export class InlineInsideStrategy extends BaseInsertionStrategy {
  readonly name = 'inline-inside' as const
  protected readonly inlineTranslation = true

  apply(plan: InsertionPlan): InsertionResult {
    const spacer = plan.target.ownerDocument.createElement('span')
    spacer.dataset.lingoflowTranslationSpacer = plan.blockId
    spacer.textContent = '  '
    markGeneratedNode(spacer, plan.blockId)
    const translation = this.prepareTranslationElement(plan)

    if (plan.position === 'before') {
      const first = plan.target.firstChild
      plan.target.insertBefore(translation, first)
      plan.target.insertBefore(spacer, first)
      return this.commit(plan, [translation, spacer])
    }

    plan.target.appendChild(spacer)
    plan.target.appendChild(translation)
    return this.commit(plan, [spacer, translation])
  }
}

export class InsideContainerStrategy extends BaseInsertionStrategy {
  readonly name = 'inside-container' as const
  protected readonly inlineTranslation = false

  canApply(block: TranslationBlock, binding: BlockBinding, mode: PageDisplayMode): boolean {
    return super.canApply(block, binding, mode) && INSIDE_CONTAINER_TAGS.has(binding.carrierElement.tagName.toLowerCase())
  }

  apply(plan: InsertionPlan): InsertionResult {
    const translation = this.prepareTranslationElement(plan)
    if (plan.position === 'before') plan.target.prepend(translation)
    else plan.target.appendChild(translation)
    return this.commit(plan, [translation])
  }
}

export class BeforeNestedStructureStrategy extends BaseInsertionStrategy {
  readonly name = 'before-nested-structure' as const
  protected readonly inlineTranslation = false

  canApply(block: TranslationBlock, binding: BlockBinding, mode: PageDisplayMode): boolean {
    return super.canApply(block, binding, mode) && findNestedList(binding.carrierElement) !== null
  }

  apply(plan: InsertionPlan): InsertionResult {
    const translation = this.prepareTranslationElement(plan)
    const nestedList = findNestedList(plan.target)
    if (plan.position === 'before') {
      plan.target.prepend(translation)
    } else if (nestedList) {
      plan.target.insertBefore(translation, nestedList)
    } else {
      plan.target.appendChild(translation)
    }
    return this.commit(plan, [translation])
  }
}

export class AfterBlockStrategy extends BaseInsertionStrategy {
  readonly name = 'after-block' as const
  protected readonly inlineTranslation = false

  apply(plan: InsertionPlan): InsertionResult {
    const translation = this.prepareTranslationElement(plan)
    const target = findSafeBlockAncestor(plan.target)
    target.insertAdjacentElement(plan.position === 'before' ? 'beforebegin' : 'afterend', translation)
    return this.commit(plan, [translation])
  }
}

export class StrategyRegistry {
  private readonly strategies: InsertionStrategy[] = []

  constructor(strategies: InsertionStrategy[] = []) {
    for (const s of strategies) this.register(s)
  }

  static withBuiltIns(): StrategyRegistry {
    return new StrategyRegistry([
      new LinebreakInsideStrategy(),
      new InlineInsideStrategy(),
      new InsideContainerStrategy(),
      new BeforeNestedStructureStrategy(),
      new AfterBlockStrategy(),
    ])
  }

  register(strategy: InsertionStrategy): void {
    const idx = this.strategies.findIndex(s => s.name === strategy.name)
    if (idx >= 0) this.strategies.splice(idx, 1, strategy)
    else this.strategies.push(strategy)
  }

  get(name: TranslationInsertion): InsertionStrategy | undefined {
    return this.strategies.find(s => s.name === name)
  }

  resolve(block: TranslationBlock, binding: BlockBinding, mode: PageDisplayMode): InsertionStrategy | undefined {
    const requested = this.get(block.meta.insertion)
    if (requested?.canApply(block, binding, mode)) return requested
    return this.strategies.find(s => s.canApply(block, binding, mode))
  }
}

export const defaultStrategyRegistry = StrategyRegistry.withBuiltIns()

export function createTranslationElement(
  block: Pick<TranslationBlock, 'id' | 'translatedText' | 'targetLang'>,
  doc: Document,
  inline: boolean,
): HTMLElement {
  const wrapper = doc.createElement(inline ? 'span' : 'div')
  wrapper.dataset.lingoflowTranslation = block.id
  if (block.targetLang) wrapper.lang = block.targetLang
  const inner = doc.createElement(inline ? 'span' : 'div')
  inner.classList.add('lingoflow-translation-inner')
  inner.textContent = block.translatedText ?? ''
  wrapper.appendChild(inner)
  return wrapper
}

export function markGeneratedNode(element: HTMLElement, blockId: string): void {
  element.classList.add('notranslate')
  element.dataset.lingoflowGenerated = 'true'
  element.dataset.lingoflowBlockId = blockId
  element.setAttribute('translate', 'no')
}

function getHideableSourceNodes(binding: BlockBinding): HTMLElement[] {
  return [binding.carrierElement]
}

function findNestedList(source: HTMLElement): Element | null {
  return (
    Array.from(source.children).find(child => {
      const tag = child.tagName.toLowerCase()
      return tag === 'ul' || tag === 'ol'
    }) ?? null
  )
}

export function findSafeBlockAncestor(source: HTMLElement): HTMLElement {
  if (BLOCK_TAGS.has(source.tagName.toLowerCase())) return source
  let current = source.parentElement
  while (current && current !== source.ownerDocument.body) {
    if (BLOCK_TAGS.has(current.tagName.toLowerCase())) return current
    current = current.parentElement
  }
  return source
}

const SHRINK_TO_FIT_DISPLAYS = new Set([
  'inline-block',
  'inline-flex',
  'inline-grid',
  'inline-table',
  'table-cell',
])

function shouldContainInlineSize(element: HTMLElement): boolean {
  const tag = element.tagName.toLowerCase()
  if (tag === 'td' || tag === 'th') return true
  const view = element.ownerDocument.defaultView
  if (!view) return false
  let current: HTMLElement | null = element
  for (let depth = 0; current && depth < 16; depth++) {
    const style = view.getComputedStyle(current)
    if (SHRINK_TO_FIT_DISPLAYS.has(style.display) || (style.float && style.float !== 'none')) {
      return true
    }
    current = current.parentElement
  }
  return false
}
