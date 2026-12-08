import { getDb } from '@/db'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { users } from '@/db/schema'
import { redeemDeviceCode } from '@/modules/account/deviceCode'
import { createToken } from '@/modules/integration/service'
import { HttpError, body, clientIp, corsPreflight, corsRoute, json, limit } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

const schema = z.object({ code: z.string().trim().min(1).max(40), device: z.string().trim().max(40).optional() })

/**
 * A phone that works offline connects here (#68): it trades a sign-in code from Settings → Sign in
 * on another device for a token that may only sync. No cookie is involved, so no origin check
 * either (CORS for INTEGRATION_ORIGINS, like the other routes another page may call); the code is
 * the credential, rate limited like a sign-in.
 */
export const POST = corsRoute(async (req) => {
  limit('deviceRedeem', clientIp(req), LIMITS.deviceRedeem)
  const input = await body(req, schema)
  const db = await getDb()
  const userId = await redeemDeviceCode(db, input.code)
  const [user] = await db.select({ id: users.id, displayName: users.displayName }).from(users).where(eq(users.id, userId)).limit(1)
  if (!user) throw new HttpError(401, 'invalid_code', 'This code is wrong, used or expired')
  const { token, record } = await createToken(db, user.id, { name: input.device ? `Phone sync (${input.device})` : 'Phone sync', scopes: ['sync'] })
  return json({ token, tokenId: record.id, user }, { status: 201 })
})

export const OPTIONS = corsPreflight
