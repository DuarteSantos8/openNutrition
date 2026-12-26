import { endFast, endFastSchema } from '@/modules/fasting/service'
import { once } from '@/server/idempotency'
import { madeAt } from '@/server/queued'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

/** End the running fast, now or at an earlier time. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, endFastSchema)
  return once(req, db, user.id, async (db) => {
    return json({ fast: await endFast(db, user, { ...input, endedAt: input.endedAt ?? madeAt(req) }, { tz: new URL(req.url).searchParams.get('tz') }) })
  })
})
