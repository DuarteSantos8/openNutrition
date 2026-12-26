import { listFasts, listFastsSchema, startFast, startFastSchema } from '@/modules/fasting/service'
import { once } from '@/server/idempotency'
import { madeAt } from '@/server/queued'
import { withUser } from '@/server/api'
import { body, json, query, route } from '@/server/http'

/** The running fast, the finished ones (paged, newest first) and what the card offers to start from. `tz`: the device's time zone. */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json(await listFasts(db, user, query(req, listFastsSchema), { tz: new URL(req.url).searchParams.get('tz') }))
})

/** Start a fast, now or up to seven days ago; with `endedAt` it is a past one. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, startFastSchema)
  return once(req, db, user.id, async (db) => {
    const r = await startFast(db, user, { ...input, startedAt: input.startedAt ?? madeAt(req) })
    return json({ fast: r.fast }, { status: r.created ? 201 : 200 })
  })
})
