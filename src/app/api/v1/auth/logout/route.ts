import { eq } from 'drizzle-orm'
import { getDb } from '@/db'
import { sessions } from '@/db/schema'
import { cancelOidc } from '@/server/oidc'
import { json, route } from '@/server/http'
import { clearSessionCookie, readCookie, SESSION_COOKIE, sha256 } from '@/server/session'

export const POST = route(async (req) => {
  const pending = await cancelOidc(req)
  const token = readCookie(req, SESSION_COOKIE)
  if (token) {
    const db = await getDb()
    await db.delete(sessions).where(eq(sessions.id, sha256(token)))
  }
  const headers = new Headers({ 'set-cookie': clearSessionCookie() })
  for (const cookie of pending) headers.append('set-cookie', cookie)
  return json({ ok: true }, { headers })
})
