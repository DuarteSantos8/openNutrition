import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { sessions } from '@/db/schema'
import { SESSION_COOKIE } from '@/lib/sessionCookies'
import { cancelOidc, withOidcCancellation } from '@/server/oidc'
import { errorResponse, json, route } from '@/server/http'
import { clearSessionCookie, readCookie, sha256 } from '@/server/session'

export const POST = route(req => withOidcCancellation(req, async bindings => {
  const headers = new Headers()
  let failure: Response | undefined
  try {
    const token = readCookie(req, SESSION_COOKIE)
    if (token) {
      const db = await getDb()
      await db.delete(sessions).where(eq(sessions.id, sha256(token)))
    }
    headers.append('set-cookie', clearSessionCookie())
  } catch (error) {
    failure = errorResponse(error)
  }
  try {
    for (const cookie of await cancelOidc(req, bindings)) headers.append('set-cookie', cookie)
  } catch (error) {
    failure = errorResponse(error)
  }
  const response = failure ?? json({ ok: true })
  for (const cookie of headers.getSetCookie()) response.headers.append('set-cookie', cookie)
  return response
}))
