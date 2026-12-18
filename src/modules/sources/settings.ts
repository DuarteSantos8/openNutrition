// Which databases this server shows (app_config 'sources'), on top of the environment flags for
// live lookups. A database switched off is hidden from search and the food pickers; its records
// stay in the database and come back when it is switched on again.
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { appConfig } from '@/db/schema'

/** The fixed entries of the About page that can be switched off. Each CSV table adds `csv:<id>`. */
export const SWITCHABLE_SOURCES = ['off', 'usda', 'swiss', 'tfda', 'dsld', 'user'] as const
export type SwitchableSource = (typeof SWITCHABLE_SOURCES)[number]

export const CSV_SOURCE_PREFIX = 'csv:'
export const CSV_TABLE_ID = /^[a-z0-9-]{1,24}$/
export const csvSourceId = (tableId: string) => `${CSV_SOURCE_PREFIX}${tableId}`
export const isCsvSourceId = (id: string) => id.startsWith(CSV_SOURCE_PREFIX) && CSV_TABLE_ID.test(id.slice(CSV_SOURCE_PREFIX.length))
export const isSwitchableSourceId = (id: string) => (SWITCHABLE_SOURCES as readonly string[]).includes(id) || isCsvSourceId(id)

export interface SourceSettings {
  disabled: string[]
}

const storedSchema = z.object({ disabled: z.array(z.string()) })

// like the AI settings: only the stored row is cached, and a write clears it at once
let cache: { at: number; db: Db; value: SourceSettings } | null = null

export async function loadSourceSettings(db: Db): Promise<SourceSettings> {
  if (!cache || cache.db !== db || Date.now() - cache.at > 30_000) {
    let value: SourceSettings = { disabled: [] }
    try {
      const [row] = await db.select().from(appConfig).where(eq(appConfig.key, 'sources'))
      const parsed = storedSchema.safeParse(row?.value)
      if (parsed.success) value = { disabled: parsed.data.disabled.filter(isSwitchableSourceId) }
    } catch {
      // no database yet (the public about page before migrations) is not an error: nothing is off
    }
    cache = { at: Date.now(), db, value }
  }
  return cache.value
}

export function isSourceEnabled(settings: SourceSettings, id: string): boolean {
  return !settings.disabled.includes(id)
}

export async function setSourceEnabled(db: Db, id: string, enabled: boolean): Promise<SourceSettings> {
  const cur = await loadSourceSettings(db)
  const next = new Set(cur.disabled)
  if (enabled) next.delete(id)
  else next.add(id)
  const value: SourceSettings = { disabled: [...next].sort() }
  await db
    .insert(appConfig)
    .values({ key: 'sources', value })
    .onConflictDoUpdate({ target: appConfig.key, set: { value, updatedAt: new Date() } })
  cache = null
  return value
}

/** Tests change the stored switches between cases. */
export function resetSourceSettingsCache() {
  cache = null
}
