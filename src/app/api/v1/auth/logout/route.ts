import { getDb } from '@/db'
import { repos } from '@/db/store'
import { json, route } from '@/server/http'
import { clearSessionCookie, readCookie, SESSION_COOKIE, sha256 } from '@/server/session'

export const POST = route(async (req) => {
  const token = readCookie(req, SESSION_COOKIE)
  if (token) await repos(await getDb()).sessions.remove(sha256(token))
  return json({ ok: true }, { headers: { 'set-cookie': clearSessionCookie() } })
})
