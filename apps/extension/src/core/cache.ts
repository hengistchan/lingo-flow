import Dexie, { type Table } from 'dexie'
import type { CacheEntry, CacheStats } from './types'

export type CacheKeyInput = {
  textHash: string
  sourceLang: string
  targetLang: string
  providerId: string
  model: string
  promptVersion: string
  normalizeVersion: string
}

export function buildTranslationCacheKey(input: CacheKeyInput): string {
  return [
    input.normalizeVersion,
    input.promptVersion,
    input.providerId,
    input.model,
    input.sourceLang,
    input.targetLang,
    input.textHash,
  ].join('::')
}

class LingoFlowDatabase extends Dexie {
  translations!: Table<CacheEntry, string>

  constructor(name = 'lingoflow-db') {
    super(name)
    this.version(1).stores({
      translations: 'cacheKey, domain, lastAccessedAt, createdAt',
    })
  }
}

export class TranslationCache {
  private readonly db: LingoFlowDatabase

  constructor(dbName = 'lingoflow-db') {
    this.db = new LingoFlowDatabase(dbName)
  }

  async get(cacheKey: string): Promise<CacheEntry | undefined> {
    try {
      const entry = await this.db.translations.get(cacheKey)
      if (!entry) return undefined

      const now = Date.now()
      void this.db.translations.update(cacheKey, { lastAccessedAt: now }).catch(() => {})
      return { ...entry, lastAccessedAt: now }
    } catch {
      return undefined
    }
  }

  async getMany(cacheKeys: string[]): Promise<Map<string, CacheEntry>> {
    if (cacheKeys.length === 0) return new Map()
    try {
      const uniqueKeys = [...new Set(cacheKeys)]
      const rows = await this.db.translations.bulkGet(uniqueKeys)
      const now = Date.now()
      const map = new Map<string, CacheEntry>()
      const updates: Array<{ key: string; changes: Partial<CacheEntry> }> = []

      for (const row of rows) {
        if (!row) continue
        map.set(row.cacheKey, { ...row, lastAccessedAt: now })
        updates.push({ key: row.cacheKey, changes: { lastAccessedAt: now } })
      }

      if (updates.length > 0) {
        void this.db.translations.bulkUpdate(updates).catch(() => {})
      }
      return map
    } catch {
      return new Map()
    }
  }

  async set(entry: Omit<CacheEntry, 'createdAt' | 'lastAccessedAt'>, maxEntries = 50000): Promise<void> {
    await this.setMany([entry], maxEntries)
  }

  async setMany(
    entries: Array<Omit<CacheEntry, 'createdAt' | 'lastAccessedAt'>>,
    maxEntries = 50000,
  ): Promise<void> {
    if (entries.length === 0) return
    try {
      const now = Date.now()
      const rows: CacheEntry[] = entries.map(entry => ({
        ...entry,
        createdAt: now,
        lastAccessedAt: now,
      }))
      await this.db.translations.bulkPut(rows)
      await this.evictOverflow(maxEntries)
    } catch {
      // Degrade gracefully if IndexedDB quota or transaction fails
    }
  }

  async clear(): Promise<void> {
    try {
      await this.db.translations.clear()
    } catch {
      // Ignore storage errors
    }
  }

  async clearDomain(domain: string): Promise<number> {
    if (!domain) return 0
    try {
      return await this.db.translations.where('domain').equals(domain.toLowerCase()).delete()
    } catch {
      return 0
    }
  }

  async stats(): Promise<CacheStats> {
    try {
      const byDomain: Record<string, number> = {}
      let totalEntries = 0
      await this.db.translations.orderBy('domain').eachKey(key => {
        const domain = typeof key === 'string' && key ? key : 'unknown'
        byDomain[domain] = (byDomain[domain] ?? 0) + 1
        totalEntries += 1
      })
      return { totalEntries, byDomain }
    } catch {
      return { totalEntries: 0, byDomain: {} }
    }
  }

  async close(): Promise<void> {
    this.db.close()
  }

  private async evictOverflow(maxEntries: number): Promise<void> {
    const count = await this.db.translations.count()
    if (count <= maxEntries) return
    const excess = count - maxEntries
    const oldest = await this.db.translations.orderBy('lastAccessedAt').limit(excess).primaryKeys()
    if (oldest.length > 0) {
      await this.db.translations.bulkDelete(oldest as string[])
    }
  }
}
