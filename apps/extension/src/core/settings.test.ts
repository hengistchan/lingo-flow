import { describe, expect, it } from 'vitest'
import {
  CURRENT_SETTINGS_VERSION,
  DEFAULT_SETTINGS,
  isDomainExcluded,
  migrateSettings,
  normalizeDomain,
  summarizeSettings,
} from './settings'

describe('settings', () => {
  it('migrates legacy v6 settings cleanly and drops removed fields', () => {
    const legacy = {
      version: 6,
      targetLang: 'ja',
      defaultProviderId: 'openai-compatible',
      providers: {
        'openai-compatible': {
          id: 'openai-compatible',
          presetId: 'openai-compatible',
          name: 'OpenAI-compatible',
          values: { baseUrl: 'http://localhost:11434/v1', apiKey: 'k', model: 'qwen3' },
        },
      },
      userRules: [{ id: 'old-rule' }],
      glossaries: [{ id: 'old-glossary' }],
      onboarding: { status: 'completed' },
    }

    const migrated = migrateSettings(legacy)
    expect(migrated.version).toBe(CURRENT_SETTINGS_VERSION)
    expect(migrated.targetLang).toBe('ja')
    expect(migrated.defaultProviderId).toBe('openai-compatible')
    expect(migrated.providers['google-free-translate']).toBeDefined()
    expect(migrated.providers['openai-compatible'].values.model).toBe('qwen3')
    expect(migrated.showFloatingWidget).toBe(true)
    expect(migrated.excludedDomains).toEqual([])
    expect('userRules' in migrated).toBe(false)
    expect('glossaries' in migrated).toBe(false)
  })

  it('normalizes and matches excluded domains including subdomains', () => {
    expect(normalizeDomain('https://Docs.GitHub.com/en/get-started')).toBe('docs.github.com')
    expect(normalizeDomain('  EXAMPLE.COM  ')).toBe('example.com')

    const excluded = ['github.com', 'internal.corp']
    expect(isDomainExcluded('github.com', excluded)).toBe(true)
    expect(isDomainExcluded('docs.github.com', excluded)).toBe(true)
    expect(isDomainExcluded('notgithub.com', excluded)).toBe(false)
  })

  it('summarizes settings without exposing secrets', () => {
    const summary = summarizeSettings(DEFAULT_SETTINGS)
    expect(summary.providerId).toBe('google-free-translate')
    expect(summary.providerConfigured).toBe(true)
    expect('providers' in summary).toBe(false)
  })
})
