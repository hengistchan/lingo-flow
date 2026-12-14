import { normalizeText } from '../shared'

const BLOCK_LEVEL_CHILDREN =
  'p,div,h1,h2,h3,h4,h5,h6,li,ul,ol,blockquote,table,dl,dt,dd,figure,figcaption,section,article,nav,form,pre'

export const UI_EXCLUSION_SELECTORS = [
  'button',
  '[role="button"]',
  '[role="menu"]',
  '[role="menubar"]',
  '[role="toolbar"]',
  '[role="tablist"]',
  '[role="dialog"]',
  '[role="alertdialog"]',
  '[role="status"]',
  '[role="alert"]',
  '[role="badge"]',
  'nav',
  'form',
  'footer',
  'header',
  '[data-lingoflow-ignore]',
  '[data-lingoflow-generated]',
  '[data-lingoflow-translation]',
]

export const IGNORE_SELECTORS = [
  'script',
  'style',
  'code',
  'pre',
  'textarea',
  'input',
  'button',
  'select',
  'nav',
  'footer',
  'header',
  'svg',
  'canvas',
  '[contenteditable="true"]',
  '[data-lingoflow-ignore]',
  '[data-lingoflow-generated]',
  '[data-lingoflow-translation]',
]

export type StyleCache = WeakMap<Element, CSSStyleDeclaration | null>

export function createStyleCache(): StyleCache {
  return new WeakMap<Element, CSSStyleDeclaration | null>()
}

export function getCachedStyle(element: Element, cache?: StyleCache): CSSStyleDeclaration | null {
  if (cache?.has(element)) {
    return cache.get(element) ?? null
  }
  const style = element.ownerDocument.defaultView?.getComputedStyle(element) ?? null
  cache?.set(element, style)
  return style
}

const ICON_FONT_FAMILY_PATTERN =
  /\b(material\s*(icons|symbols)|font\s*awesome|fa-solid|fa-regular|fa-brands|ionicons|icomoon|codicon|lucide|feather-?icons?|glyphicon|remixicon|bootstrap-icons)\b/i

export function isIconFontElement(element: HTMLElement, styleCache?: StyleCache): boolean {
  const style = getCachedStyle(element, styleCache)
  const rawFamily = style?.fontFamily
  if (!rawFamily) return false
  const primaryFamily = rawFamily.split(',')[0]?.replace(/['"]/g, '').trim() ?? ''
  return ICON_FONT_FAMILY_PATTERN.test(primaryFamily)
}

export function hasNoTranslateMarker(element: HTMLElement): boolean {
  let current: HTMLElement | null = element
  while (current) {
    const tag = current.tagName.toLowerCase()
    if (tag === 'html' || tag === 'body') {
      // Ignore root-level notranslate shells commonly added by multi-language frameworks
      break
    }
    const translateAttr = current.getAttribute('translate')?.toLowerCase()
    if (translateAttr === 'yes' || translateAttr === '') {
      return false
    }
    if (translateAttr === 'no' || current.classList.contains('notranslate')) {
      return true
    }
    current = getComposedParent(current)
  }
  return false
}

export const INTERACTIVE_SELECTORS = [
  'a',
  'button',
  'input',
  'select',
  'textarea',
  '[role="button"]',
  '[role="link"]',
  '[role="tab"]',
  '[role="menuitem"]',
  '[role="checkbox"]',
  '[role="radio"]',
]

export function isGeneratedByLingoFlow(element: HTMLElement): boolean {
  if (element.dataset.lingoflowGenerated === 'true') return true
  if (element.dataset.lingoflowTranslation) return true
  if (element.dataset.lingoflowTranslationBreak) return true
  if (element.dataset.lingoflowTranslationSpacer) return true
  return !!element.closest(
    '[data-lingoflow-generated="true"], [data-lingoflow-translation], [data-lingoflow-translation-break], [data-lingoflow-translation-spacer]',
  )
}

export function hasTooManyInteractiveElements(element: HTMLElement, maxInteractiveElements = 5): boolean {
  return element.querySelectorAll(INTERACTIVE_SELECTORS.join(',')).length >= maxInteractiveElements
}

export function isTranslatableTableCell(element: HTMLElement, maxInteractiveElements = 4): boolean {
  const tagName = element.tagName.toLowerCase()
  if (tagName !== 'td' && tagName !== 'th') return true
  return element.querySelectorAll(INTERACTIVE_SELECTORS.join(',')).length < maxInteractiveElements
}

export function isInsideUIExclusion(element: HTMLElement): boolean {
  return !!element.closest(UI_EXCLUSION_SELECTORS.join(','))
}

export function isVisible(element: HTMLElement, styleCache?: StyleCache): boolean {
  let current: HTMLElement | null = element

  while (current) {
    if (current.hidden || current.getAttribute('aria-hidden') === 'true') return false

    const style = getCachedStyle(current, styleCache)
    if (
      style?.display === 'none' ||
      style?.visibility === 'hidden' ||
      style?.visibility === 'collapse' ||
      style?.contentVisibility === 'hidden'
    ) {
      return false
    }

    if (isHiddenDetailsContent(element, current)) return false
    current = getComposedParent(current)
  }

  return true
}

export function isInViewport(element: HTMLElement): boolean {
  const view = element.ownerDocument.defaultView
  if (!view || typeof element.getBoundingClientRect !== 'function') return true
  const rect = element.getBoundingClientRect()
  if (rect.width === 0 && rect.height === 0) return false
  const viewportHeight = view.innerHeight || 900
  const buffer = 200
  return rect.bottom >= -buffer && rect.top <= viewportHeight + buffer
}

export function hasBlockLevelChildren(element: HTMLElement): boolean {
  return !!element.querySelector(BLOCK_LEVEL_CHILDREN)
}

export function getElementRawText(element: HTMLElement): string {
  return normalizeText(element.innerText || element.textContent || '')
}

function getComposedParent(element: HTMLElement): HTMLElement | null {
  if (element.parentElement) return element.parentElement

  const root = element.getRootNode()
  const ShadowRootConstructor = element.ownerDocument.defaultView?.ShadowRoot
  if (ShadowRootConstructor && root instanceof ShadowRootConstructor) {
    return root.host instanceof HTMLElement ? root.host : null
  }
  return null
}

function isHiddenDetailsContent(element: HTMLElement, ancestor: HTMLElement): boolean {
  if (ancestor.tagName.toLowerCase() !== 'details' || (ancestor as HTMLDetailsElement).open) {
    return false
  }
  const summary = Array.from(ancestor.children).find(child => child.tagName.toLowerCase() === 'summary')
  return !(summary instanceof HTMLElement && (summary === element || summary.contains(element)))
}
