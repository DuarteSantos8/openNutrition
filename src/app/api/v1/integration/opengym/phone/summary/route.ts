import { phoneSummary } from '@/modules/integration/phoneLink'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

/** The file this app hands to openGym on the same phone: the last 90 days as summary.v1 in a link.v1 envelope. */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json(await phoneSummary(db, user))
})
