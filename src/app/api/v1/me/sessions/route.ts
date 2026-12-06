import { repos } from '@/db/store'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user, auth } = await withUser(req)
  const rows = await repos(db).sessions.ofUser(user.id)
  return json({
    sessions: rows.map((s) => ({ current: s.id === auth.sessionId, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, userAgent: s.userAgent })),
  })
})

/** Sign out every other device. */
export const DELETE = route(async (req) => {
  const { db, user, auth } = await withUser(req)
  await repos(db).sessions.removeOthers(user.id, auth.sessionId ?? '')
  return json({ ok: true })
})
