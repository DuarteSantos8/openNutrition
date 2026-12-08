// The worker's side of "sync with my server" (#68): the phone's database, read and written for the
// page, which carries the requests to the server (src/lib/client/deviceSync.ts).
import { z } from 'zod'
import { localUser } from '@/modules/account/local'
import { connect, disconnect, inbox, outbox, publicState, readState, recordError } from '@/modules/sync/device'
import { getDb } from './shims/db'
import type { LocalRequest } from './protocol'

const ok = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } })
const bad = (message: string) => ok({ error: { code: 'invalid_input', message } }, 400)
const parse = <T>(r: LocalRequest, schema: z.ZodType<T>): T | null => {
  try {
    return schema.parse(JSON.parse(new TextDecoder().decode(r.body ?? new ArrayBuffer(0))))
  } catch {
    return null
  }
}

const connectSchema = z.object({ server: z.url().max(300), token: z.string().min(10).max(200), serverUserId: z.uuid(), serverName: z.string().max(200).nullish() })
const inboxSchema = z.object({ pairing: z.string().max(64).optional(), sentCursor: z.string().regex(/^\d+$/), pushed: z.array(z.any()), pulled: z.any() })

/** /api/local/sync/…, or null when the path is not one of these. */
export async function syncRoute(r: LocalRequest, url: URL): Promise<Response | null> {
  if (!url.pathname.startsWith('/api/local/sync')) return null
  const db = await getDb()
  const path = url.pathname.replace(/\/$/, '')
  const m = r.method.toUpperCase()
  if (path === '/api/local/sync' && m === 'GET') return ok(publicState(await readState(db)))
  if (path === '/api/local/sync/connect' && m === 'POST') {
    const input = parse(r, connectSchema)
    if (!input) return bad('server, token and serverUserId are needed')
    await connect(db, { ...input, server: new URL(input.server).origin })
    return ok(publicState(await readState(db)))
  }
  if (path === '/api/local/sync/disconnect' && m === 'POST') {
    await disconnect(db)
    return ok({ connected: false })
  }
  if (path === '/api/local/sync/outbox' && m === 'GET') {
    const s = await readState(db)
    if (!s) return ok({ error: { code: 'not_connected', message: 'Not connected to a server' } }, 409)
    const o = await outbox(db, await localUser(db))
    return ok({ server: s.server, token: s.token, serverCursor: s.serverCursor, ...o })
  }
  if (path === '/api/local/sync/inbox' && m === 'POST') {
    const input = parse(r, inboxSchema)
    if (!input || !input.pulled || typeof input.pulled !== 'object') return bad('sentCursor, pushed and pulled are needed')
    return ok(await inbox(db, await localUser(db), input))
  }
  if (path === '/api/local/sync/error' && m === 'POST') {
    const input = parse(r, z.object({ message: z.string().max(1000) }))
    if (input) await recordError(db, input.message)
    return ok({ ok: true })
  }
  return ok({ error: { code: 'not_found', message: 'No such route' } }, 404)
}
