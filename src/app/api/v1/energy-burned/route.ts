import { burnedSchema, listBurned, parseRange, saveBurned } from '@/modules/analytics/service'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

// Energy burned per day, from Apple Health or Health Connect: the phone reads it and sends it here.
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const { from, to } = parseRange(new URL(req.url).searchParams)
  return json({ items: await listBurned(db, user.id, from, to) })
})

/** { source, days: [{ date, active, basal }] }: each day as the phone counts it now (a resend is harmless) */
export const PUT = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ saved: await saveBurned(db, user.id, await body(req, burnedSchema)) })
})
