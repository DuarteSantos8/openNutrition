'use client'
// Browser-side API client: typed errors, offline detection, a tiny cache with revalidation.
import { uuid } from '@/lib/client/uuid'
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { apiFetch } from './transport'
import { localISO } from './format'
import { learnMeal } from './mealTimes'
import { noteMade } from './tour'
import type { NutrientMap } from '@/lib/nutrients/registry'
import { IS_LOCAL, serverReachable } from './local'
import { daySeen, enqueue, entryPreview, foodSent, nextTick, outboxReady, overlay, PENDING, pendingOps, queueable, subscribeOutbox, type Preview } from './outbox'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public details?: unknown,
  ) {
    super(message)
  }
  get offline() {
    // status 0: no answer at all; 503 "offline": the service worker answering in its place
    return this.status === 0 || this.code === 'offline'
  }
  /** something in front of the server says that it is not there right now */
  get away() {
    return this.code === 'server_away'
  }
}

/** A proxy answering for a server that is not there (restarting, being updated); 52x is Cloudflare. */
export const gatewayStatus = (s: number) => (s >= 502 && s <= 504) || (s >= 520 && s <= 530)

interface Opts {
  method?: string
  body?: unknown
  form?: FormData
  signal?: AbortSignal
  /** ms without an answer that count as no connection */
  timeout?: number
  /** the browser finishes sending it when the page goes away meanwhile; for small bodies only (64 KB in all) */
  keepalive?: boolean
  /** for a diary entry logged while offline: its name and nutrients, shown until it is synced */
  hint?: { name?: string; nutrients?: NutrientMap }
}

/** What a queued write looks like in the day it belongs to until it is sent. */
function previewFor(method: string, path: string, body: unknown, hint: Opts['hint']): Preview | undefined {
  const id = (re: RegExp) => decodeURIComponent(re.exec(path)?.[1] ?? '')
  const b = (body ?? {}) as Record<string, unknown>
  if (method === 'POST' && path === '/api/v1/diary/entries') return entryPreview(b, hint)
  // a saved meal waits as one line with its totals; the server turns it into its foods
  if (method === 'POST' && /\/saved-meals\/[^/]+\/log$/.test(path)) {
    const p = entryPreview({ ...b, amount: 1, unit: 'serving' }, hint)
    return p?.kind === 'entry' ? { ...p, savedMealId: id(/saved-meals\/([^/]+)/) } : p
  }
  if (method === 'DELETE' && /\/diary\/entries\//.test(path)) return { kind: 'remove', id: id(/entries\/([^/]+)/) }
  if (method === 'PATCH' && /\/diary\/entries\//.test(path)) return { kind: 'patch', id: id(/entries\/([^/]+)/), amount: b.amount as number, unit: b.unit as string, mealSlot: b.mealSlot as string, custom: b.custom as { name: string; nutrients: NutrientMap } | undefined }
  if (path.endsWith('/duplicate')) return { kind: 'duplicate', id: id(/entries\/([^/]+)\/duplicate/) }
  if (method === 'POST' && path === '/api/v1/intakes') return { kind: 'intake', date: b.date as string, supplementId: b.supplementId as string, time: b.scheduledTime as string | undefined }
  if (method === 'POST' && path === '/api/v1/fasts') return { kind: 'fast-start', startedAt: (b.startedAt as string) ?? new Date().toISOString(), endedAt: (b.endedAt as string) ?? null, goalHours: (b.goalHours as number) ?? null }
  if (method === 'POST' && path.startsWith('/api/v1/fasts/end')) return { kind: 'fast-end', endedAt: (b.endedAt as string) ?? new Date().toISOString() }
  return undefined
}

export async function api<T = unknown>(path: string, opts: Opts = {}): Promise<T> {
  const method = opts.method ?? (opts.form || opts.body !== undefined ? 'POST' : 'GET')
  const got = !opts.form && outboxReady() && queueable(method, path) ? ((await queued(method, path, opts)) as T) : await send<T>(path, opts)
  if (method === 'POST') learnMeal(path, opts.body, localISO())
  noteMade(method, path)
  return got
}

/**
 * A write that may wait: sent at once when online (with an idempotency key), stored in the
 * outbox when there is no connection, when the request fails on the way, or when older writes
 * are still waiting (so the order stays right).
 */
async function queued(method: string, path: string, opts: Opts) {
  const op = { id: uuid(), method, path, body: opts.body, at: Date.now(), preview: previewFor(method, path, opts.body, opts.hint), label: opts.hint?.name ?? ((opts.body as { custom?: { name?: string }; snapshot?: { name?: string } } | undefined)?.custom?.name ?? (opts.body as { snapshot?: { name?: string } } | undefined)?.snapshot?.name) }
  if (path.includes(PENDING) || path.includes(encodeURIComponent(PENDING)) || !serverReachable() || pendingOps().length) return enqueue(op)
  const done = foodSent(op)
  try {
    const got = await send(path, { ...opts, method, key: op.id, timeout: 15000 })
    done(true)
    return got
  } catch (e) {
    // the server, or something in front of it, broke off: it may have saved this, so the day is asked for again
    const unsure = e instanceof ApiError && !e.offline && !e.away && (e.status >= 500 || e.code === 'bad_answer')
    done(unsure)
    if (unsure) invalidate('/api/v1/diary/')
    // it may have arrived all the same, only the answer got lost
    if (e instanceof ApiError && (e.offline || e.away)) return enqueue({ ...op, tried: true })
    throw e
  }
}

async function send<T>(path: string, opts: Opts & { key?: string; timeout?: number }): Promise<T> {
  const headers: Record<string, string> = { accept: 'application/json' }
  if (opts.key) headers['idempotency-key'] = opts.key
  let body: BodyInit | undefined
  if (opts.form) body = opts.form
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body)
    headers['content-type'] = 'application/json'
  }
  const reads = !body && (opts.method ?? 'GET') === 'GET'
  let res: Response
  let text: string
  try {
    res = await apiFetch(path, { method: opts.method ?? (body ? 'POST' : 'GET'), headers, body, keepalive: opts.keepalive, credentials: 'same-origin', signal: opts.timeout ? AbortSignal.any([AbortSignal.timeout(opts.timeout), ...(opts.signal ? [opts.signal] : [])]) : opts.signal })
    // read in here as well: the connection can also go while the answer is on its way
    text = await res.text()
  } catch (e) {
    // the caller cancelled; anything else (no network, our own timeout) counts as offline
    if (opts.signal?.aborted) throw e
    if (reads) setAway(path, true)
    throw new ApiError(0, 'offline', 'offline')
  }
  if (reads) setAway(path, res.headers.has('x-kept-copy') || (gatewayStatus(res.status) && !/"code":\s*"/.test(text)))
  let data: unknown = null
  try {
    data = text ? JSON.parse(text) : null
  } catch {
    // "all fine" without data we can read: something in between answered (a proxy, a login page)
    if (res.ok) throw new ApiError(502, 'bad_answer', 'Unexpected answer from the server')
  }
  if (!res.ok) {
    const err = (data as { error?: { code?: unknown; message?: string; details?: unknown } } | null)?.error
    // a proxy's own error can carry a number there; the screens read a word
    const word = (v: unknown) => (typeof v === 'string' && v ? v : undefined)
    if (res.status === 401 && typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('on:unauthenticated'))
    // our server always says why in a word of its own
    if (gatewayStatus(res.status) && !word(err?.code)) throw new ApiError(res.status, 'server_away', res.statusText)
    throw new ApiError(res.status, word(err?.code) ?? word((data as { status?: unknown } | null)?.status) ?? 'http_' + res.status, err?.message ?? res.statusText, err?.details ?? data)
  }
  return data as T
}

// ------------------------------------------------------------------- cache --
// A small external store: one entry per GET path, shared by every component that reads it.
// Stale data stays on screen while a refetch runs.

interface Entry {
  data?: unknown
  /** the server's answer; `data` is this with the waiting offline writes applied */
  raw?: unknown
  error: ApiError | null
}
const EMPTY: Entry = { error: null }
const entries = new Map<string, Entry>()
const mounted = new Map<string, number>()
const subs = new Set<() => void>()
const notify = () => subs.forEach((f) => f())

// one request per path at a time: two cards asking for the same thing share it (Today asked for
// the openGym training twice). `fresh` (after a write, a reload, back online) always asks again,
// and only the newest answer for a path is kept.
const inflight = new Map<string, { n: number; p: Promise<void> }>()
let seq = 0
/** when each path last came back: a card mounting a moment after another got the same answer uses it */
const gotAt = new Map<string, number>()
const FRESH_MS = 3000

function fetchPath(path: string, fresh = false): Promise<void> {
  const running = inflight.get(path)
  if (running && !fresh) return running.p
  if (!fresh && entries.get(path)?.error === null && Date.now() - (gotAt.get(path) ?? 0) < FRESH_MS) return Promise.resolve()
  const n = ++seq
  const askedAt = nextTick()
  const p = (async () => {
    try {
      const raw = await api(path)
      if (inflight.get(path)?.n !== n) return
      entries.set(path, { raw, data: overlay(path, raw), error: null })
      gotAt.set(path, Date.now())
      const day = /^\/api\/v1\/diary\/(\d{4}-\d\d-\d\d)$/.exec(path)?.[1]
      if (day) daySeen(day, askedAt)
    } catch (e) {
      if (inflight.get(path)?.n !== n) return
      const err = e instanceof ApiError ? e : new ApiError(0, 'offline', String(e))
      const prev = entries.get(path)
      entries.set(path, { raw: prev?.raw, data: prev?.data, error: err })
    } finally {
      if (inflight.get(path)?.n === n) inflight.delete(path)
    }
    notify()
  })()
  inflight.set(path, { n, p })
  return p
}

// A screen asks for everything at once, its cards before itself, and a browser sends only six at a time:
// the diary of the day came seventh. So what one screen asks for is collected, and the day goes first, with its
// goals: they decide what stands above the food, which would move down under the finger if they came later.
const asked = new Set<string>()
const FIRST = /^\/api\/v1\/(diary\/\d{4}-\d\d-\d\d$|me\/targets\?)/
const HEAD_START_MS = 120
function ask(path: string) {
  asked.add(path)
  if (asked.size > 1) return
  queueMicrotask(() => {
    const all = [...asked]
    asked.clear()
    const first = all.filter((p) => FIRST.test(p))
    const send = () => all.forEach((p) => !first.includes(p) && mounted.get(p) && void fetchPath(p))
    const answered = Promise.all(first.map((p) => fetchPath(p)))
    // the cards share one database with it: they wait for the day to be there, but never long
    if (first.every((p) => entries.get(p)?.data !== undefined)) send()
    else void Promise.race([answered, new Promise((r) => setTimeout(r, HEAD_START_MS))]).then(send)
  })
}

/** Asks before the screen that needs it is there; the screen then takes this answer. Nothing is shown by it. */
export function askAhead(...paths: string[]) {
  for (const p of paths) void fetchPath(p)
}

// the outbox changed: show waiting writes in every cached answer they belong to
if (typeof window !== 'undefined')
  subscribeOutbox(() => {
    for (const [path, e] of entries) if (e.raw !== undefined) entries.set(path, { ...e, data: overlay(path, e.raw) })
    notify()
  })

/** Another account: nothing of the last one stays in memory. */
export function dropCache() {
  entries.clear()
  gotAt.clear()
  inflight.clear()
  notify()
}

/** Refetch every mounted path that starts with one of the prefixes; drop the others from the cache. */
export function invalidate(...prefixes: string[]) {
  // food logged, moved or deleted: the fasting card reads the last meal from the diary
  if (prefixes.some((p) => p.startsWith('/api/v1/diary'))) prefixes = [...prefixes, '/api/v1/fasts']
  // a first answer still on its way counts too: it was asked before the change and would show the old state
  for (const key of new Set([...entries.keys(), ...inflight.keys()])) {
    if (!prefixes.some((p) => key.startsWith(p))) continue
    if (mounted.get(key)) void fetchPath(key, true)
    else entries.delete(key)
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', refreshAll)
  window.addEventListener('focus', refreshAll)
}

export interface ApiState<T> {
  data: T | undefined
  error: ApiError | null
  loading: boolean
  reload: () => Promise<void>
  setData: (d: T | ((prev: T | undefined) => T)) => void
}

const subscribe = (cb: () => void) => {
  subs.add(cb)
  return () => {
    subs.delete(cb)
  }
}

export function useApi<T>(path: string | null): ApiState<T> {
  const entry = useSyncExternalStore(subscribe, () => (path ? (entries.get(path) ?? EMPTY) : EMPTY), () => EMPTY)
  useEffect(() => {
    if (!path) return
    mounted.set(path, (mounted.get(path) ?? 0) + 1)
    ask(path)
    return () => {
      mounted.set(path, (mounted.get(path) ?? 1) - 1)
    }
  }, [path])
  const reload = useCallback(() => (path ? fetchPath(path, true) : Promise.resolve()), [path])
  const setData = useCallback(
    (d: T | ((prev: T | undefined) => T)) => {
      if (!path) return
      const next = typeof d === 'function' ? (d as (prev: T | undefined) => T)(entries.get(path)?.raw as T | undefined) : d
      entries.set(path, { raw: next, data: overlay(path, next), error: null })
      notify()
    },
    [path],
  )
  const data = entry.data as T | undefined
  return { data, error: entry.error, loading: !!path && data === undefined && !entry.error, reload, setData }
}

/** Does something on screen that asks for one of these (by the start of the path) still have no answer at all? And did one fail? */
export function useFirstAnswers(...starts: string[]): 'waiting' | 'failed' | 'there' {
  return useSyncExternalStore(
    subscribe,
    () => {
      let failed = false
      for (const [path, n] of mounted) {
        if (n < 1 || !starts.some((s) => path.startsWith(s))) continue
        const e = entries.get(path)
        if (!e) return 'waiting'
        failed ||= !!e.error
      }
      return failed ? 'failed' : 'there'
    },
    () => 'there',
  )
}

// ----------------------------------------------------------------- online --

// The phone has a network, but the server behind it does not answer: what is on screen is the last copy.
let away = false
/** what came as an old copy, or not at all: asked for again until it is there */
const old = new Set<string>()
let again: ReturnType<typeof setTimeout> | undefined
const awaySubs = new Set<() => void>()
function refreshAll() {
  mounted.forEach((n, key) => n > 0 && void fetchPath(key, true))
}
function setAway(path: string, now: boolean) {
  if (IS_LOCAL || typeof window === 'undefined') return
  if (now) old.add(path)
  else old.delete(path)
  if (old.size && !again)
    again = setTimeout(() => {
      again = undefined
      const paths = [...old].filter((p) => (mounted.get(p) ?? 0) > 0)
      old.clear() // whoever is still not answered comes back in
      for (const p of paths) void fetchPath(p, true)
    }, 10_000)
  if (now === away) return
  away = now
  awaySubs.forEach((f) => f())
}
/** Ask the server again right now. */
export const askAgain = () => refreshAll()
export function useServerAway(): boolean {
  return useSyncExternalStore((cb) => (awaySubs.add(cb), () => void awaySubs.delete(cb)), () => away, () => false)
}

function subscribeOnline(cb: () => void) {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}

export function useOnline(): boolean {
  return useSyncExternalStore(subscribeOnline, serverReachable, () => true)
}
