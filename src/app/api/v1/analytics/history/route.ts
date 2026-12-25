import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { users } from '@/db/schema'
import { history, parseRange } from '@/modules/analytics/service'
import { syncIfStale } from '@/modules/integration/opengym'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const q = new URL(req.url).searchParams
  const { from, to } = parseRange(q)
  // the day that is still open where the person lives; left out of the averages
  const today = z.iso.date().safeParse(q.get('today')).data
  // linked openGym weigh-ins (and its weight goal) are refreshed when the charts are opened,
  // at most every few hours; the goal is read back afterwards so the chart shows the synced one
  await syncIfStale(db, user.id)
  const [fresh] = await db.select({ settings: users.settings }).from(users).where(eq(users.id, user.id))
  const s = fresh?.settings ?? user.settings
  return json({ ...(await history(db, user, from, to, today)), weightGoal: s.targetWeightKg ? { kg: s.targetWeightKg, source: s.targetWeightSource ?? 'manual' } : null })
})
