// SQL predicate for the databases a server shows. Read-time only: rows stay in the catalogue and
// diary entries keep their snapshots, so switching a database back on brings everything back.
import { sql, type SQL } from 'drizzle-orm'
import { foods } from '@/db/schema'
import { isCsvSourceId, type SourceSettings } from '../sources/settings'

/** Hide the sources this server switched off. A user's own foods stay visible when 'user' is off. */
export function foodSourceFilter(settings: SourceSettings, userId: string): SQL {
  const hidden: SQL[] = []
  for (const id of settings.disabled) {
    if (id === 'user') {
      hidden.push(sql`not (${foods.source} = 'user' and (${foods.createdBy} is null or ${foods.createdBy} <> ${userId}))`)
    } else if (isCsvSourceId(id)) {
      const tableId = id.slice('csv:'.length)
      hidden.push(sql`not (${foods.source} = 'csv' and ${foods.sourceId} like ${tableId + ':%'})`)
    } else if (id !== 'dsld') {
      hidden.push(sql`${foods.source} <> ${id}`)
    }
  }
  return hidden.length ? sql`(${sql.join(hidden, sql` and `)})` : sql`true`
}
