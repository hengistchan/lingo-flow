import { createStyleCache, hasNoTranslateMarker, IGNORE_SELECTORS, INTERACTIVE_SELECTORS, isGeneratedByLingoFlow, isVisible, type StyleCache } from './filters'
import { getSourceOnlyText } from './inline-tokenization'

export const CONTENT_ROOT_SELECTORS = [
  'main',
  'article',
  '[role="main"]',
  '.markdown-body',
  '.prose',
  '#content',
  '#mw-content-text',
  '.mw-parser-output',
  '.md-content',
]

const GENERIC_ROOT_SELECTORS = [
  'main',
  'article',
  '[role="main"]',
  'section',
  'div',
  '.markdown-body',
  '.comment-body',
]

const SHELL_TAGS = new Set(['main', 'body'])
const SHELL_SELECTORS = [
  'nav',
  'aside',
  'header',
  'footer',
  '[role="navigation"]',
  '[role="complementary"]',
  '.sidebar',
  '.toc',
  '.navbox',
  '.infobox',
  '.menu',
  '.toolbar',
]

export type DiscoverContentRootsOptions = {
  contentRootSelectors?: string[]
  excludeSelectors?: string[]
  minRootTextLength?: number
  maxSelectedRoots?: number
  styleCache?: StyleCache
}

type RootCandidate = {
  element: HTMLElement
  source: 'rule' | 'default' | 'generic'
  selectorIndex: number
  textLength: number
  paragraphCount: number
  headingCount: number
  listItemCount: number
  tableCount: number
  linkDensity: number
  interactiveCount: number
  interactiveDensity: number
  score: number
}

export function discoverContentRoots(
  root: Document | HTMLElement | ShadowRoot,
  options: DiscoverContentRootsOptions = {},
): HTMLElement[] {
  const explicitSelectors = options.contentRootSelectors?.length
    ? options.contentRootSelectors
    : CONTENT_ROOT_SELECTORS
  const explicitSource = options.contentRootSelectors?.length ? 'rule' : 'default'
  const excludeSelectors = options.excludeSelectors?.length ? options.excludeSelectors : IGNORE_SELECTORS
  const minTextLength = options.minRootTextLength ?? 60
  const maxSelectedRoots = options.maxSelectedRoots ?? 12

  const candidates = new Map<HTMLElement, RootCandidate>()
  collectCandidates(root, explicitSelectors, explicitSource, candidates)
  collectCandidates(root, GENERIC_ROOT_SELECTORS, 'generic', candidates)

  const styleCache = options.styleCache ?? createStyleCache()
  const eligible: RootCandidate[] = []
  for (const candidate of candidates.values()) {
    if (!isVisible(candidate.element, styleCache)) continue
    if (isGeneratedByLingoFlow(candidate.element)) continue
    if (hasNoTranslateMarker(candidate.element)) continue
    if (matchesSelfOrClosest(candidate.element, excludeSelectors)) continue
    if (
      candidate.linkDensity >= 0.68 &&
      candidate.paragraphCount === 0 &&
      candidate.headingCount === 0
    ) {
      continue
    }
    if (candidate.interactiveCount >= 3 && candidate.interactiveDensity >= 0.45) continue

    const readableUnits =
      candidate.paragraphCount + candidate.headingCount + candidate.listItemCount + candidate.tableCount
    const preferredHint =
      candidate.source === 'rule' ||
      candidate.element.tagName.toLowerCase() === 'article' ||
      candidate.element.tagName.toLowerCase() === 'main'
    if (preferredHint && candidate.textLength >= 20 && readableUnits >= 1) {
      eligible.push(candidate)
      continue
    }
    if (candidate.textLength < minTextLength || readableUnits < 1) continue
    eligible.push(candidate)
  }

  // If explicit rule selectors matched, scope to them
  const ruleMatches =
    explicitSource === 'rule' ? eligible.filter(c => c.source === 'rule') : []
  const pool = ruleMatches.length > 0 ? ruleMatches : eligible

  const ranked = [...pool].sort((a, b) => b.score - a.score)
  const selected: RootCandidate[] = []

  for (const candidate of ranked) {
    const nested = selected.find(
      existing =>
        existing.element.contains(candidate.element) || candidate.element.contains(existing.element),
    )
    if (nested) {
      if (shouldReplaceNested(candidate, nested)) {
        selected.splice(selected.indexOf(nested), 1, candidate)
      }
      continue
    }
    selected.push(candidate)
    if (selected.length >= maxSelectedRoots) break
  }

  if (selected.length > 0) {
    return selected.map(c => c.element)
  }

  return getFallbackRoots(root)
}

function collectCandidates(
  root: Document | HTMLElement | ShadowRoot,
  selectors: string[],
  source: 'rule' | 'default' | 'generic',
  candidates: Map<HTMLElement, RootCandidate>,
): void {
  selectors.forEach((selector, selectorIndex) => {
    let matches: Element[]
    try {
      matches = Array.from(root.querySelectorAll(selector))
      if (root instanceof HTMLElement && root.matches(selector)) {
        matches.unshift(root)
      }
    } catch {
      return
    }

    for (const el of matches) {
      if (!(el instanceof HTMLElement)) continue
      if (candidates.has(el)) continue
      candidates.set(el, measureAndScore(el, source, selectorIndex))
    }
  })
}

function measureAndScore(
  element: HTMLElement,
  source: 'rule' | 'default' | 'generic',
  selectorIndex: number,
): RootCandidate {
  const text = getSourceOnlyText(element)
  const descendants = Array.from(element.querySelectorAll<HTMLElement>('*')).filter(
    el => !isGeneratedByLingoFlow(el),
  )
  const linkTextLength = descendants
    .filter(el => el.tagName.toLowerCase() === 'a')
    .reduce((sum, link) => sum + getSourceOnlyText(link).length, 0)
  const interactiveSelector = INTERACTIVE_SELECTORS.join(',')
  const interactiveCount = descendants.filter(el => el.matches(interactiveSelector)).length
  const paragraphCount = descendants.filter(el => el.tagName.toLowerCase() === 'p').length
  const headingCount = descendants.filter(el => /^h[1-6]$/.test(el.tagName.toLowerCase())).length
  const listItemCount = descendants.filter(el => el.tagName.toLowerCase() === 'li').length
  const tableCount = descendants.filter(el => /^(table|td|th)$/.test(el.tagName.toLowerCase())).length
  const linkDensity = text.length === 0 ? 0 : linkTextLength / text.length
  const interactiveDensity = descendants.length === 0 ? 0 : interactiveCount / descendants.length

  const tagName = element.tagName.toLowerCase()
  const sourceBoost = source === 'rule' ? 280 : source === 'default' ? 180 : 0
  const semanticBoost =
    tagName === 'article'
      ? 320
      : tagName === 'main' || element.getAttribute('role') === 'main'
        ? 180
        : element.classList.contains('markdown-body')
          ? 140
          : 0

  let shellPenalty = 0
  if (SHELL_TAGS.has(tagName) && element.querySelector('article,section,.markdown-body')) {
    shellPenalty += 450
  }
  if (element.querySelector(SHELL_SELECTORS.join(','))) {
    shellPenalty += 160
  }

  const score = Math.round(
    Math.min(text.length, 3200) +
      paragraphCount * 160 +
      headingCount * 130 +
      listItemCount * 35 +
      tableCount * 35 +
      sourceBoost +
      semanticBoost -
      linkDensity * 900 -
      interactiveDensity * 700 -
      shellPenalty -
      selectorIndex * 6,
  )

  return {
    element,
    source,
    selectorIndex,
    textLength: text.length,
    paragraphCount,
    headingCount,
    listItemCount,
    tableCount,
    linkDensity,
    interactiveCount,
    interactiveDensity,
    score,
  }
}

function shouldReplaceNested(candidate: RootCandidate, existing: RootCandidate): boolean {
  if (!existing.element.contains(candidate.element)) return false
  const existingTag = existing.element.tagName.toLowerCase()
  if (existingTag === 'article') return false
  if (candidate.element.tagName.toLowerCase() === 'article') return true
  if (SHELL_TAGS.has(existingTag) && candidate.score >= existing.score * 0.72) return true
  return candidate.score > existing.score + 300
}

function matchesSelfOrClosest(element: HTMLElement, selectors: string[]): boolean {
  const joined = selectors.join(',')
  if (!joined) return false
  try {
    return element.matches(joined) || !!element.closest(joined)
  } catch {
    return false
  }
}

function getFallbackRoots(root: Document | HTMLElement | ShadowRoot): HTMLElement[] {
  if (root.nodeType === 9) {
    const doc = root as Document
    if (doc.body) return [doc.body]
    if (doc.documentElement instanceof HTMLElement) return [doc.documentElement]
    return []
  }
  if (root instanceof HTMLElement) return [root]
  return Array.from(root.children).filter((el): el is HTMLElement => el instanceof HTMLElement)
}
