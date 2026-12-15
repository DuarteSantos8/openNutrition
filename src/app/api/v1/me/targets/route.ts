import { setTargets, targetsFor, targetsSchema } from '@/modules/account/service'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const today = new URL(req.url).searchParams.get('date') ?? new Date().toISOString().slice(0, 10)
  // `current` is the target for that day (training or rest day included); `base` the one you set
  return json(await targetsFor(db, user, today))
})

export const PUT = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ target: await setTargets(db, user.id, await body(req, targetsSchema)) })
})
