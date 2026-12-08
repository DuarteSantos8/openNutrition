// "Sync with my server" in the on-phone app (#68): the page carries the phone's changes to the
// person's server and the server's back. The phone's database work happens in the worker
// (local/sync.ts, modules/sync/device.ts); this file only talks: to the worker through apiFetch, to
// the server through the app's native HTTP (no CORS, the same way the server picker probes a server),
// or fetch in a plain browser.
import { apiFetch } from './transport'

type Bridge = { nativePromise?: (plugin: string, method: string, options?: object) => Promise<unknown> }
const cap = () => (typeof window === 'undefined' ? undefined : (window as unknown as { Capacitor?: Bridge }).Capacitor)

export interface SyncStatus {
  connected: boolean
  server?: string
  serverName?: string | null
  lastSyncAt?: string | null
  lastError?: string | null
  /** the connection this status belongs to */
  pairing?: string
  problems?: { table: string; key: string; reason: string; message?: string }[]
}

/** lastError when the server did not answer at all */
export const UNREACHABLE = 'unreachable'

export class SyncError extends Error {
  constructor(public status: number, public code: string, message: string) {
    super(message)
  }
}

/** One request to the server, JSON both ways. */
async function net(url: string, method: 'GET' | 'POST', token: string | null, data?: unknown): Promise<unknown> {
  const headers: Record<string, string> = { accept: 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  if (data !== undefined) headers['content-type'] = 'application/json'
  let status: number
  let body: unknown
  const c = cap()
  if (c?.nativePromise) {
    const r = (await c.nativePromise('CapacitorHttp', 'request', { url, method, headers, data, connectTimeout: 15000, readTimeout: 60000 })) as { status: number; data: unknown }
    status = r.status
    body = r.data
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body)
      } catch {
        /* not JSON: an error page */
      }
    }
  } else {
    const res = await fetch(url, { method, headers, body: data === undefined ? undefined : JSON.stringify(data) })
    status = res.status
    body = await res.json().catch(() => null)
  }
  if (status >= 400 || status === 0) {
    const e = (body as { error?: { code?: string; message?: string } } | null)?.error
    throw new SyncError(status, e?.code ?? 'http_' + status, e?.message ?? `The server answered ${status}`)
  }
  return body
}

async function local<T>(path: string, data?: unknown): Promise<T> {
  const res = await apiFetch(path, data === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) })
  const body = await res.json().catch(() => null)
  if (!res.ok) throw new SyncError(res.status, body?.error?.code ?? 'local', body?.error?.message ?? 'The phone could not do that')
  return body as T
}

/** https://host[:port], from whatever was typed ("192.168.1.11:3443", "nutrition.example.org/"). */
export function serverOrigin(raw: string): string | null {
  let s = raw.trim()
  if (!s) return null
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s
  try {
    const u = new URL(s)
    return u.hostname ? u.origin : null
  } catch {
    return null
  }
}

/** After every round: the status for the settings card, and whether records came in (screens then reload). */
export const SYNC_EVENT = 'on:server-sync'
export type SyncEventDetail = { status: SyncStatus; applied: number }
const announce = async (applied: number) => {
  const status = await syncStatus().catch(() => null)
  if (status) window.dispatchEvent(new CustomEvent<SyncEventDetail>(SYNC_EVENT, { detail: { status, applied } }))
}

export const syncStatus = () => local<SyncStatus>('/api/local/sync')

/** Trade a sign-in code from the server (Settings → Sign in on another device) for a sync token, then sync. */
export async function connectServer(rawServer: string, code: string, device = 'phone'): Promise<SyncStatus> {
  const server = serverOrigin(rawServer)
  if (!server) throw new SyncError(400, 'invalid_server', 'That is not a server address')
  const r = (await net(`${server}/api/v1/sync/pair`, 'POST', null, { code, device })) as { token: string; user: { id: string; displayName: string } }
  await local('/api/local/sync/connect', { server, token: r.token, serverUserId: r.user.id, serverName: r.user.displayName })
  await syncNow()
  return syncStatus()
}

export const disconnectServer = async () => {
  const s = await local<SyncStatus>('/api/local/sync/disconnect', {})
  void announce(0)
  return s
}

let running: Promise<SyncStatus> | null = null
let again = false

/** One round: send this phone's changes, fetch the server's, apply them here. One at a time. */
export function syncNow(): Promise<SyncStatus> {
  if (running) {
    again = true
    return running
  }
  running = (async () => {
    try {
      do {
        again = false
        await round()
      } while (again)
    } finally {
      running = null
    }
    return syncStatus()
  })()
  return running
}

async function round() {
  const status = await syncStatus()
  if (!status.connected) return
  // the connection whose credentials this round uses: the status's until the outbox answers, then the outbox's
  let pairing = status.pairing
  try {
    const out = await local<{ pairing: string; server: string; token: string; serverCursor: string | null; cursor: string; batches: { changes: unknown[]; refs: unknown }[] }>('/api/local/sync/outbox')
    pairing = out.pairing
    const pushed = []
    for (const b of out.batches) pushed.push(await net(`${out.server}/api/v1/sync`, 'POST', out.token, b))
    const pulled = await net(`${out.server}/api/v1/sync${out.serverCursor ? `?since=${out.serverCursor}` : ''}`, 'GET', out.token)
    const r = await local<{ applied: number }>('/api/local/sync/inbox', { pairing: out.pairing, sentCursor: out.cursor, pushed, pulled })
    await announce(r.applied)
  } catch (e) {
    // no answer at all (no network, server off, wrong address): a fixed word the screen translates
    // recorded on that connection only: the worker drops it if another one has been made meanwhile
    if (!(e instanceof SyncError && e.code === 'stale')) await local('/api/local/sync/error', { message: e instanceof SyncError ? e.message : UNREACHABLE, pairing }).catch(() => {})
    await announce(0)
    throw e
  }
}

let timer: ReturnType<typeof setTimeout> | null = null
/** Soon after a change here (several changes in a row make one round). */
export function syncSoon(ms = 4000) {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    timer = null
    void syncNow().catch(() => {})
  }, ms)
}

let started = false
/** In the on-phone app: sync on start, soon after a change, when the app comes back to the front, when the network returns, and every few minutes. */
export function startAutoSync() {
  if (started || typeof window === 'undefined') return
  started = true
  const go = () => void syncNow().catch(() => {})
  go()
  window.addEventListener('online', go)
  window.addEventListener('on:local-write', () => syncSoon())
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && go())
  setInterval(go, 5 * 60_000)
}
