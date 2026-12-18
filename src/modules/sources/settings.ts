// Which databases this server shows (app_config 'sources'), on top of the environment flags for
// live lookups. A database switched off is hidden from search and the food pickers; its records
// stay in the database and come back when it is switched on again.
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { appConfig } from '@/db/schema'
import { CSV_TABLE_ID } from './csv'

/** The fixed entries of the About page that can be switched off. Each CSV table adds `csv:<id>`. */
export const SWITCHABLE_SOURCES = ['off', 'usda', 'swiss', 'tfda', 'dsld', 'user'] as const
export type SwitchableSource = (typeof SWITCHABLE_SOURCES)[number]

export const CSV_SOURCE_PREFIX = 'csv:'
export const csvSourceId = (tableId: string) => `${CSV_SOURCE_PREFIX}${tableId}`
export const isCsvSourceId = (id: string) => id.startsWith(CSV_SOURCE_PREFIX) && CSV_TABLE_ID.test(id.slice(CSV_SOURCE_PREFIX.length))
export const isSwitchableSourceId = (id: string) => (SWITCHABLE_SOURCES as readonly string[]).includes(id) || isCsvSourceId(id)

export interface SourceSettings {
  disabled: string[]
}

const storedSchema = z.object({ disabled: z.array(z.string()) })

// like the AI settings: only the stored row is cached, and a write clears it at once. A read
// that started before a write does not publish its older row (the generation moved on).
let cache: { at: number; db: Db; value: SourceSettings } | null = null
let generation = 0

export async function loadSourceSettings(db: Db): Promise<SourceSettings> {
  if (cache && cache.db === db && Date.now() - cache.at <= 30_000) return cache.value
  const started = generation
  const [row] = await db.select().from(appConfig).where(eq(appConfig.key, 'sources'))
  const parsed = storedSchema.safeParse(row?.value)
  const value: SourceSettings = parsed.success ? { disabled: parsed.data.disabled.filter(isSwitchableSourceId) } : { disabled: [] }
  if (generation === started) cache = { at: Date.now(), db, value }
  return value
}

export function isSourceEnabled(settings: SourceSettings, id: string): boolean {
  return !settings.disabled.includes(id)
}

/**
 * Add or remove one id from the stored list in a single statement, so two admins toggling
 * different databases at once never overwrite each other's change, then read the result back.
 */
export async function setSourceEnabled(db: Db, id: string, enabled: boolean): Promise<SourceSettings> {
  const value = enabled
    ? sql`jsonb_build_object('disabled', coalesce((select jsonb_agg(v order by v) from (select distinct v from jsonb_array_elements_text(coalesce(${appConfig.value} -> 'disabled', '[]'::jsonb)) t(v) where v <> ${id}) s), '[]'::jsonb))`
    : sql`jsonb_build_object('disabled', coalesce((select jsonb_agg(v order by v) from (select distinct v from jsonb_array_elements_text(coalesce(${appConfig.value} -> 'disabled', '[]'::jsonb)) t(v) union select ${id} as v) s), '[]'::jsonb))`
  await db
    .insert(appConfig)
    .values({ key: 'sources', value: enabled ? { disabled: [] } : { disabled: [id] } })
    .onConflictDoUpdate({ target: appConfig.key, set: { value, updatedAt: new Date() } })
  generation++
  cache = null
  return loadSourceSettings(db)
}

/** Tests change the stored switches between cases. */
export function resetSourceSettingsCache() {
  generation++
  cache = null
}
