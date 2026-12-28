import { getDb } from '@/db'
import { ceremonySchema, loginVerify } from '@/modules/account/passkeys'
import { body, clientIp, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'
import { createBrowserSession } from '@/server/oidc'
import { publicUser, sessionCookie } from '@/server/session'

/** Step 2 of a passkey sign-in: the signed challenge in, a session cookie out. */
export const POST = route(async (req) => {
  limit('login', clientIp(req), LIMITS.login)
  const input = await body(req, ceremonySchema)
  const db = await getDb()
  const account = await loginVerify(db, input)
  const { user, ...s } = await createBrowserSession(db, req, async () => account)
  return json({ user: publicUser(user) }, { headers: { 'set-cookie': sessionCookie(s.token, s.expiresAt) } })
})
