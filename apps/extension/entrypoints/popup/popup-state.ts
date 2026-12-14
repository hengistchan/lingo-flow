import { getLanguageLabel, t } from '../../src/core/shared'
import type { PageTranslationStatus, UiLocale } from '../../src/core/types'

export type PopupPrimaryAction = 'translate' | 'stop' | 'retry' | 'retranslate'

export function isTranslatableUrl(url: string | undefined): boolean {
  if (!url) return false
  return /^https?:\/\//i.test(url)
}

export function resolvePopupPrimaryAction(
  pageStatus: PageTranslationStatus | null,
  selectedTargetLang: string,
): PopupPrimaryAction {
  if (!pageStatus || pageStatus.status === 'idle') return 'translate'
  if (pageStatus.status === 'translating') return 'stop'
  if (
    (pageStatus.status === 'partial' || pageStatus.status === 'failed') &&
    pageStatus.retryableBlocks > 0 &&
    pageStatus.targetLang === selectedTargetLang
  ) {
    return 'retry'
  }
  return 'retranslate'
}

export function formatPrimaryActionLabel(
  action: PopupPrimaryAction,
  targetLang: string,
  locale: UiLocale,
): string {
  const language = getLanguageLabel(targetLang, locale)
  switch (action) {
    case 'stop':
      return t(locale, 'popup.stop')
    case 'retry':
      return t(locale, 'popup.retryFailed')
    case 'retranslate':
      return t(locale, 'popup.translateAgain', { language })
    default:
      return t(locale, 'popup.translateTo', { language })
  }
}

export function formatPopupStatusText(
  pageStatus: PageTranslationStatus | null,
  excluded: boolean,
  supported: boolean,
  locale: UiLocale,
): string {
  if (!supported) return t(locale, 'popup.status.unsupported')
  if (excluded) return t(locale, 'popup.status.excluded')
  if (!pageStatus) return t(locale, 'popup.status.ready')

  switch (pageStatus.status) {
    case 'translating':
      return t(locale, 'popup.status.translating')
    case 'done':
      return t(locale, 'popup.status.done')
    case 'partial':
      return t(locale, 'popup.status.partial')
    case 'failed':
      return t(locale, 'popup.status.failed')
    case 'cancelled':
      return t(locale, 'popup.status.cancelled')
    default:
      return t(locale, 'popup.status.ready')
  }
}
