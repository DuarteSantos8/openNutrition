import { CSV_TABLE_ID } from '@/modules/sources/csv'
import { deleteCsvTable } from '@/modules/sources/csv-import'
import { csvSourceId, isSourceEnabled, loadSourceSettings, setSourceEnabled } from '@/modules/sources/settings'
import { withAdmin, type Params } from '@/server/api'
import { HttpError, json, route } from '@/server/http'

/** Admin: remove one imported CSV table from the catalogue. Diary entries keep their numbers. */
export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db } = await withAdmin(req)
  const { id } = await params
  if (!CSV_TABLE_ID.test(id)) throw new HttpError(400, 'invalid_table_id', 'The table id must be up to 24 lower-case letters, digits or dashes')
  const deleted = await deleteCsvTable(db, id)
  const csvId = csvSourceId(id)
  if (!isSourceEnabled(await loadSourceSettings(db), csvId)) await setSourceEnabled(db, csvId, true)
  return json({ id, deleted })
})
