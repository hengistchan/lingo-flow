import { getDomain } from './shared'
import type { BuiltInSiteRule } from './types'

export const BUILT_IN_SITE_RULES: readonly BuiltInSiteRule[] = [
  {
    id: 'wikipedia',
    name: 'Wikipedia',
    hosts: ['wikipedia.org'],
    contentRoots: ['#mw-content-text .mw-parser-output', '.mw-parser-output'],
    excludeSelectors: ['.infobox', '.navbox', '.metadata', '.reflist', '.mw-editsection', '.toc', '.hatnote'],
  },
  {
    id: 'github',
    name: 'GitHub',
    hosts: ['github.com'],
    contentRoots: ['.markdown-body', '.comment-body'],
    excludeSelectors: ['.blob-code', '.highlight', 'pre', 'code', '.file-header'],
  },
  {
    id: 'docs-generic',
    name: 'Documentation',
    hosts: ['developer.mozilla.org', 'docs.github.com', 'vuejs.org', 'react.dev', 'typescriptlang.org'],
    contentRoots: ['main article', 'main .content', 'main', 'article', '.md-content'],
    excludeSelectors: ['.sidebar', '.toc', 'nav', 'aside'],
  },
]

export function matchBuiltInSiteRule(url: string): BuiltInSiteRule | undefined {
  const host = getDomain(url)
  if (!host) return undefined

  return BUILT_IN_SITE_RULES.find(rule =>
    rule.hosts.some(ruleHost => host === ruleHost || host.endsWith(`.${ruleHost}`)),
  )
}
