import { getDb } from '@/db'
import { eq } from 'drizzle-orm'
import { users } from '@/db/schema'
import { redeemDeviceCode, redeemDeviceSchema } from '@/modules/account/deviceCode'
import { HttpError, body, clientIp, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'
import { createBrowserSession } from '@/server/oidc'
import { publicUser, sessionCookie } from '@/server/session'

/** The other device trades the code for a session, like a sign-in (and rate limited like one). */
export const POST = route(async (req) => {
  limit('deviceRedeem', clientIp(req), LIMITS.deviceRedeem)
  const input = await body(req, redeemDeviceSchema)
  const db = await getDb()
  const { user, ...s } = await createBrowserSession(db, req, async tx => {
    const userId = await redeemDeviceCode(tx, input.code)
    const [user] = await tx.select().from(users).where(eq(users.id, userId)).limit(1)
    if (!user) throw new HttpError(401, 'invalid_code', 'This code is wrong, used or expired')
    return user
  })
  return json({ user: publicUser(user) }, { headers: { 'set-cookie': sessionCookie(s.token, s.expiresAt) } })
})
