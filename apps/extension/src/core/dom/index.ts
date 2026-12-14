import { findAllShadowRoots, sha256 } from '../shared'
import type {
  BlockBinding,
  BlockType,
  TranslationBlock,
  TranslationInsertion,
  TranslationPosition,
} from '../types'
import { discoverContentRoots } from './content-root'
import {
  createStyleCache,
  hasBlockLevelChildren,
  hasNoTranslateMarker,
  hasTooManyInteractiveElements,
  IGNORE_SELECTORS,
  isGeneratedByLingoFlow,
  isIconFontElement,
  isInsideUIExclusion,
  isInViewport,
  isTranslatableTableCell,
  isVisible,
  type StyleCache,
} from './filters'
import { extractInlineText } from './inline-tokenization'

export * from './content-root'
export * from './filters'
export * from './inline-tokenization'

const DEFAULT_TRANSLATABLE_SELECTORS = [
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'li',
  'blockquote',
  'td',
  'th',
  'dd',
  'figcaption',
]

export type ExtractBlocksOptions = {
  ruleId?: string
  contentRootSelectors?: string[]
  excludeSelectors?: string[]
  translatableSelectors?: string[]
  translationPosition?: TranslationPosition
  minTextLength?: number
  includeShadowDom?: boolean
}

export type ExtractedBlock = {
  block: TranslationBlock
  binding: BlockBinding
}

export async function extractBlocks(
  root: Document | HTMLElement,
  options: ExtractBlocksOptions = {},
): Promise<ExtractedBlock[]> {
  const excludeSelectors = [...IGNORE_SELECTORS, ...(options.excludeSelectors ?? [])]
  const translatableSelectors = options.translatableSelectors?.length
    ? options.translatableSelectors
    : DEFAULT_TRANSLATABLE_SELECTORS
  const minTextLength = options.minTextLength ?? 20
  const translationPosition = options.translationPosition ?? 'after'
  const ruleId = options.ruleId ?? 'generic'

  const styleCache = createStyleCache()
  const contentRoots = discoverContentRoots(root, {
    contentRootSelectors: options.contentRootSelectors,
    excludeSelectors,
    styleCache,
  })

  const collected: ExtractedBlock[] = []
  const seenElements = new Set<HTMLElement>()
  let blockSeq = 0

  const scanRoot = async (scanTarget: HTMLElement | ShadowRoot, shadowRoot?: ShadowRoot) => {
    const elements = collectCandidateElements(scanTarget, translatableSelectors)
    for (const element of elements) {
      if (seenElements.has(element)) continue
      if (shouldSkipElement(element, excludeSelectors, seenElements, styleCache)) continue

      const blockType = detectBlockType(element)
      const { text, requestText, inlineTokens } = extractInlineText(element)
      if (!meetsLengthThreshold(text, blockType, minTextLength)) continue

      seenElements.add(element)
      const textHash = await sha256(text)
      const blockId = element.dataset.lingoflowBlockId || `lf_${++blockSeq}_${textHash.slice(0, 8)}`
      element.dataset.lingoflowBlockId = blockId

      const insertion = selectInsertionStrategy(element, blockType)
      const block: TranslationBlock = {
        id: blockId,
        sourceText: text,
        requestText,
        normalizedText: text,
        textHash,
        inlineTokens,
        meta: {
          blockType,
          insertion,
          translationPosition,
          tagName: element.tagName.toLowerCase(),
          ruleId,
          inViewport: isInViewport(element),
        },
        status: 'idle',
      }

      const binding: BlockBinding = {
        blockId,
        commonAncestor: element,
        carrierElement: element,
        sourceNodes: Array.from(element.childNodes).filter(node => {
          if (node instanceof HTMLElement && isGeneratedByLingoFlow(node)) return false
          return true
        }),
        shadowRoot,
      }

      collected.push({ block, binding })
    }
  }

  for (const contentRoot of contentRoots) {
    await scanRoot(contentRoot)
  }

  if (options.includeShadowDom !== false) {
    const shadows = findAllShadowRoots(root)
    for (const shadow of shadows) {
      await scanRoot(shadow, shadow)
    }
  }

  return collected
}

function collectCandidateElements(
  root: HTMLElement | ShadowRoot,
  selectors: string[],
): HTMLElement[] {
  const joined = selectors.join(',')
  if (!joined) return []
  try {
    const matches = Array.from(root.querySelectorAll<HTMLElement>(joined))
    if (root instanceof HTMLElement && root.matches(joined)) {
      matches.unshift(root)
    }
    return matches
  } catch {
    return []
  }
}

function shouldSkipElement(
  element: HTMLElement,
  excludeSelectors: string[],
  seenElements: Set<HTMLElement>,
  styleCache?: StyleCache,
): boolean {
  if (!isVisible(element, styleCache)) return true
  if (isGeneratedByLingoFlow(element)) return true
  if (hasNoTranslateMarker(element)) return true
  if (isIconFontElement(element, styleCache)) return true
  if (isInsideUIExclusion(element)) return true
  if (matchesExclude(element, excludeSelectors)) return true
  if (hasTooManyInteractiveElements(element)) return true
  if (!isTranslatableTableCell(element)) return true

  const tagName = element.tagName.toLowerCase()
  // Skip container block if it wraps other block-level elements (except li with nested ul/ol, handled by extractInlineText)
  if (tagName === 'blockquote' && element.querySelector('p')) return true
  if (tagName === 'div' && hasBlockLevelChildren(element)) return true

  // Skip if an ancestor is already selected (except nested <li> inside <li>)
  let parent = element.parentElement
  while (parent) {
    if (seenElements.has(parent) && !(tagName === 'li' && parent.tagName.toLowerCase() === 'li')) {
      return true
    }
    parent = parent.parentElement
  }

  return false
}

function matchesExclude(element: HTMLElement, selectors: string[]): boolean {
  const joined = selectors.join(',')
  if (!joined) return false
  try {
    return element.matches(joined) || !!element.closest(joined)
  } catch {
    return false
  }
}

function detectBlockType(element: HTMLElement): BlockType {
  const tagName = element.tagName.toLowerCase()
  if (/^h[1-6]$/.test(tagName)) return 'heading'
  if (tagName === 'li') return 'list'
  if (tagName === 'blockquote') return 'quote'
  if (tagName === 'td' || tagName === 'th') return 'table'
  if (tagName === 'figcaption') return 'caption'
  if (tagName === 'dd') return 'description'
  return 'paragraph'
}

function meetsLengthThreshold(text: string, blockType: BlockType, minTextLength: number): boolean {
  if (!text) return false
  // Skip pure numbers or punctuation
  if (/^[\d\s.,:;!?/%+\-–—()[\]{}]+$/.test(text)) return false
  if (blockType === 'heading' || blockType === 'caption' || blockType === 'description') {
    return text.length >= 2
  }
  if (blockType === 'table') {
    return text.length >= Math.min(minTextLength, 12)
  }
  return text.length >= minTextLength
}

function selectInsertionStrategy(element: HTMLElement, blockType: BlockType): TranslationInsertion {
  const tagName = element.tagName.toLowerCase()
  if (tagName === 'li') {
    const hasNestedList = Array.from(element.children).some(child => {
      const childTag = child.tagName.toLowerCase()
      return childTag === 'ul' || childTag === 'ol'
    })
    return hasNestedList ? 'before-nested-structure' : 'inside-container'
  }
  if (tagName === 'td' || tagName === 'th' || tagName === 'figcaption') {
    return 'inside-container'
  }
  if (blockType === 'heading') {
    return 'after-block'
  }
  return 'after-block'
}
