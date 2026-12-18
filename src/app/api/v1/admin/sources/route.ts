import { z } from 'zod'
import { clearBarcodeCaches } from '@/modules/foods/service'
import { isSwitchableSourceId, setSourceEnabled } from '@/modules/sources/settings'
import { withAdmin } from '@/server/api'
import { body, HttpError, json, route } from '@/server/http'

const toggleSchema = z.object({ id: z.string().trim().min(1).max(40), enabled: z.boolean() })

/** Admin: show or hide one database on this server. Its foods stay in the catalogue. */
export const PATCH = route(async (req) => {
  const { db } = await withAdmin(req)
  const input = await body(req, toggleSchema)
  if (!isSwitchableSourceId(input.id)) throw new HttpError(400, 'invalid_source', 'No such data source')
  const settings = await setSourceEnabled(db, input.id, input.enabled)
  clearBarcodeCaches()
  return json({ id: input.id, enabled: input.enabled, disabled: settings.disabled })
})
