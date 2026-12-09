import { pull, pullSchema, push, pushSchema } from '@/modules/sync/service'
import { withUser } from '@/server/api'
import { body, checkOrigin, corsPreflight, corsRoute, json, query } from '@/server/http'

// The phone app reaches these through its native HTTP; a browser page on another origin (the on-phone
// build tried out on a computer) only when INTEGRATION_ORIGINS lists it. A token is the usual
// credential; a request without one rides on the session cookie, so it must come from this origin.

/** Everything the person owns, or what changed since `since` (the cursor of the last answer). */
export const GET = corsRoute(async (req) => {
  const { db, user } = await withUser(req, 'sync')
  const { since } = query(req, pullSchema)
  return json(await pull(db, user.id, since ?? null))
})

/** A device's changes; the later change of each record wins. */
export const POST = corsRoute(async (req) => {
  checkOrigin(req)
  const { db, user } = await withUser(req, 'sync')
  return json(await push(db, user, await body(req, pushSchema)))
})

export const OPTIONS = corsPreflight
