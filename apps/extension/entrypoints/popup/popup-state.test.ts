import { describe, expect, it } from 'vitest'
import type { PageTranslationStatus } from '../../src/core/types'
import {
  formatPopupStatusText,
  formatPrimaryActionLabel,
  isTranslatableUrl,
  resolvePopupPrimaryAction,
} from './popup-state'

function makeStatus(overrides: Partial<PageTranslationStatus> = {}): PageTranslationStatus {
  return {
    status: 'idle',
    url: 'https://example.com/article',
    domain: 'example.com',
    targetLang: 'zh-Hans',
    displayMode: 'bilingual',
    dynamicTranslation: true,
    excluded: false,
    totalBlocks: 3,
    translatedBlocks: 0,
    failedBlocks: 0,
    retryableBlocks: 0,
    cancelledBlocks: 0,
    cacheHits: 0,
    ...overrides,
  }
}

describe('popup-state', () => {
  it('detects translatable http/https URLs', () => {
    expect(isTranslatableUrl('https://example.com/docs')).toBe(true)
    expect(isTranslatableUrl('http://127.0.0.1:8080/page')).toBe(true)
    expect(isTranslatableUrl('chrome://extensions')).toBe(false)
    expect(isTranslatableUrl(undefined)).toBe(false)
  })

  it('derives the right primary action for every page status', () => {
    expect(resolvePopupPrimaryAction(null, 'zh-Hans')).toBe('translate')
    expect(resolvePopupPrimaryAction(makeStatus({ status: 'idle' }), 'zh-Hans')).toBe('translate')
    expect(resolvePopupPrimaryAction(makeStatus({ status: 'translating' }), 'zh-Hans')).toBe('stop')
    expect(
      resolvePopupPrimaryAction(
        makeStatus({ status: 'partial', retryableBlocks: 1, targetLang: 'ja' }),
        'ja',
      ),
    ).toBe('retry')
    // Changing target language switches from retry to retranslate
    expect(
      resolvePopupPrimaryAction(
        makeStatus({ status: 'partial', retryableBlocks: 1, targetLang: 'ja' }),
        'fr',
      ),
    ).toBe('retranslate')
    expect(resolvePopupPrimaryAction(makeStatus({ status: 'done' }), 'zh-Hans')).toBe('retranslate')
  })

  it('formats labels and status messages accurately', () => {
    expect(formatPrimaryActionLabel('translate', 'ja', 'en')).toBe('Translate to Japanese')
    expect(formatPrimaryActionLabel('stop', 'ja', 'en')).toBe('Stop translation')
    expect(formatPrimaryActionLabel('retry', 'ja', 'en')).toBe('Retry failed items')
    expect(formatPopupStatusText(null, true, true, 'en')).toBe('Site excluded from translation')
    expect(formatPopupStatusText(null, false, false, 'en')).toBe('Cannot translate this page')
    expect(formatPopupStatusText(makeStatus({ status: 'done' }), false, true, 'en')).toBe(
      'Translation complete',
    )
  })
})
