import { pull, pullSchema, push, pushSchema } from '@/modules/sync/service'
import { withUser } from '@/server/api'
import { body, json, query, route } from '@/server/http'

/** Everything the person owns, or what changed since `since` (the cursor of the last answer). */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const { since } = query(req, pullSchema)
  return json(await pull(db, user.id, since ?? null))
})

/** A device's changes; the later change of each record wins. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return json(await push(db, user, await body(req, pushSchema)))
})
