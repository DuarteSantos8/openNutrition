'use client'
// Offline outbox. Logging food, drinks, supplements and weight works without a connection:
// the write is stored here (per user, in localStorage), shown at once in the day it belongs to
// (marked as pending), and sent when the connection is back. Every write carries an
// Idempotency-Key from its first attempt, so a retry never logs anything twice.
import { serverReachable } from './local'
import { apiFetch } from './transport'
import { localISO } from './format'
import { QUEUED_HEADER } from './queuedHeader'
import { breaksFast, type FastsAnswer } from '@/lib/fasting'
import { nutrientsFor, sumNutrients } from '@/lib/nutrients/calc'
import { VOLUME_UNITS } from '@/lib/nutrients/units'
import type { NutrientMap } from '@/lib/nutrients/registry'
import type { Day, Entry, StackItem } from './types'

export type Preview =
  | { kind: 'entry'; date: string; mealSlot: string; name: string; brand?: string | null; amount: number; unit: string; nutrients: NutrientMap; ml?: number; savedMealId?: string }
  | { kind: 'remove'; id: string }
  | { kind: 'duplicate'; id: string }
  | { kind: 'patch'; id: string; amount?: number; unit?: string; mealSlot?: string; custom?: { name: string; nutrients: NutrientMap } }
  | { kind: 'intake'; date: string; supplementId: string; time?: string }
  | { kind: 'fast-start'; startedAt: string; endedAt: string | null; goalHours: number | null }
  | { kind: 'fast-end'; endedAt: string }

export interface Op {
  id: string
  method: string
  path: string
  body?: unknown
  at: number
  preview?: Preview
  /** a short name for messages: "Banane" */
  label?: string
  /** on its way to the server right now (from this or another tab) */
  sending?: boolean
  /** went out once without an answer: the server may have it already, and its key brings back that first version */
  tried?: boolean
}

export const PENDING = 'pending:'

/** Writes that may wait for the connection. Everything else (settings, targets) needs it. */
const QUEUEABLE: [string, RegExp][] = [
  ['POST', /^\/api\/v1\/diary\/entries$/],
  ['PATCH', /^\/api\/v1\/diary\/entries\/[^/]+$/],
  ['DELETE', /^\/api\/v1\/diary\/entries\/[^/]+$/],
  ['POST', /^\/api\/v1\/diary\/entries\/[^/]+\/duplicate$/],
  ['POST', /^\/api\/v1\/diary\/copy$/],
  ['POST', /^\/api\/v1\/saved-meals\/[^/]+\/log$/],
  ['POST', /^\/api\/v1\/intakes$/],
  ['DELETE', /^\/api\/v1\/intakes\/[^/]+$/],
  ['POST', /^\/api\/v1\/body-weights$/],
  ['POST', /^\/api\/v1\/fasts$/],
  ['POST', /^\/api\/v1\/fasts\/end(\?.*)?$/],
]
export const queueable = (method: string, path: string) => QUEUEABLE.some(([m, r]) => m === method && r.test(path))

// ------------------------------------------------------------------ storage --
// The queue lives in localStorage and is re-read before every change and every send, so two
// tabs never overwrite each other's writes; sending runs under a Web Lock, so only one tab
// sends at a time.

let user: string | null = null
let ops: Op[] = []
/** pending entry (op id) -> the id the server gave it, for writes made after it was sent */
let ids: Record<string, string> = {}
let syncing = false
let lastError: string | null = null
const subs = new Set<() => void>()
const key = () => `on-outbox:${user}`
const idsKey = () => `on-outbox-ids:${user}`

function load() {
  try {
    ops = user ? (JSON.parse(localStorage.getItem(key()) ?? '[]') as Op[]) : []
    ids = user ? (JSON.parse(localStorage.getItem(idsKey()) ?? '{}') as Record<string, string>) : {}
  } catch {
    // unreadable storage: keep what this tab has
  }
}
function publish() {
  snap = { pending: ops.length, syncing, error: lastError }
  subs.forEach((f) => f())
}
function save() {
  try {
    if (user) {
      localStorage.setItem(key(), JSON.stringify(ops))
      const keys = Object.keys(ids)
      if (keys.length > 200) for (const k of keys.slice(0, keys.length - 200)) delete ids[k]
      localStorage.setItem(idsKey(), JSON.stringify(ids))
    }
  } catch {
    // storage full or blocked: the queue still lives for this session
  }
  publish()
}

export function setOutboxUser(id: string | null) {
  if (id === user) return
  user = id
  unseen = []
  ops = []
  ids = {}
  load()
  publish()
  if (ops.length) void flush()
}
export const outboxReady = () => user !== null
export const pendingOps = () => ops
type Place = { date: string; meal?: string }
/** The day (and meal) a write puts food into. */
function foodInto(o: Pick<Op, 'path' | 'body' | 'preview'>): Place | null {
  if (o.path === '/api/v1/diary/copy') {
    const b = o.body as { toDate: string; fromMeal?: string; toMeal?: string }
    return { date: b.toDate, meal: b.toMeal ?? b.fromMeal }
  }
  return o.preview?.kind === 'entry' && o.preview.mealSlot !== 'drinks' ? { date: o.preview.date, meal: o.preview.mealSlot } : null
}

// Food on its way to the server, and food that arrived after the day on screen was asked for: until the day has been
// asked for again it still looks empty. `at` counts requests, not time; Infinity while the answer is still out.
let clock = 0
export const nextTick = () => ++clock
let unseen: (Place & { at: number })[] = []
/** Call before a write is sent; what it returns, once the server has it (true) or it came to nothing here (false). */
export function foodSent(o: Pick<Op, 'path' | 'body' | 'preview'>): (arrived: boolean) => void {
  const to = foodInto(o)
  if (!to) return () => {}
  const mark = { ...to, at: Infinity }
  unseen.push(mark)
  publish() // what offers this copy goes, and comes back when it was refused
  return (arrived) => {
    if (arrived) mark.at = nextTick()
    else unseen = unseen.filter((x) => x !== mark)
    publish()
  }
}
/** The day has come back: it holds everything that had arrived when it was asked for. */
export function daySeen(date: string, askedAt: number) {
  unseen = unseen.filter((x) => x.date !== date || x.at > askedAt)
}

/** Whether food for this day (and meal) is still to be sent, or not on screen yet. A copied day or meal cannot be shown
 *  before it has arrived, so the day still looks empty and would offer the same copy again. */
export const foodWaiting = (date: string, meal?: string) =>
  [...ops.map(foodInto), ...unseen].some((x) => x?.date === date && (!meal || !x.meal || x.meal === meal))

/** The id of a still-waiting entry in a path like /diary/entries/pending:abc, or null. */
function pendingTarget(path: string): string | null {
  const t = /\/diary\/entries\/([^/]+)/.exec(path)?.[1]
  if (!t) return null
  const d = decodeURIComponent(t)
  return d.startsWith(PENDING) ? d.slice(PENDING.length) : null
}
/**
 * The write about an entry that has arrived. A saved meal waits as one line but arrives as several
 * entries (their ids joined with commas): deleting that line deletes each of them.
 */
function arrived(op: Op, opId: string, serverIds: string): Op[] {
  const list = serverIds.split(',')
  if (list.length === 1) return [retarget(op, opId, list[0])]
  return op.method === 'DELETE' ? list.map((id, i) => ({ ...retarget(op, opId, id), id: `${op.id}-${i}` })) : []
}

/** Point writes about a pending entry at the id the server gave it. */
function retarget(op: Op, opId: string, serverId: string): Op {
  const path = op.path.replace(encodeURIComponent(PENDING + opId), serverId).replace(PENDING + opId, serverId)
  const p = op.preview && 'id' in op.preview && op.preview.id === PENDING + opId ? { ...op.preview, id: serverId } : op.preview
  return { ...op, path, preview: p as Preview | undefined }
}

// ------------------------------------------------------------------ enqueue --

/**
 * Store a write for later. A write about an entry that is itself still waiting changes that
 * entry's queued request, unless that one is being sent right now or went out before without an
 * answer: then it waits behind it and is pointed at the server's id once that is known.
 */
export function enqueue(op: Op): unknown {
  load()
  const waiting = pendingTarget(op.path)
  if (waiting) {
    const orig = ops.find((o) => o.id === waiting)
    // (a copy still to be made has only the server's entry to go by: a change to it, or a copy of it, comes after it)
    const later = orig?.path.endsWith('/duplicate') && op.method !== 'DELETE'
    if (orig && !orig.sending && !orig.tried && !later) {
      if (op.method === 'DELETE') ops = ops.filter((o) => o.id !== orig.id)
      else if (op.method === 'PATCH') {
        const b = op.body as { amount?: number; unit?: string; mealSlot?: string; date?: string; custom?: { name: string; nutrients: NutrientMap } }
        const p = orig.preview?.kind === 'entry' ? orig.preview : null
        if (p && b.amount && p.amount && (b.unit ?? p.unit) === p.unit) p.nutrients = scale(p.nutrients, b.amount / p.amount)
        if (p && b.custom) Object.assign(p, { name: b.custom.name, nutrients: scale(b.custom.nutrients, p.amount || 1) })
        orig.body = { ...(orig.body as Record<string, unknown>), ...b }
        if (p) Object.assign(p, { amount: b.amount ?? p.amount, unit: b.unit ?? p.unit, mealSlot: b.mealSlot ?? p.mealSlot, date: b.date ?? p.date })
      } else if (op.path.endsWith('/duplicate')) {
        ops.push({ ...orig, id: op.id, at: op.at, preview: orig.preview && { ...orig.preview } })
        save()
        return synthetic(op)
      }
      save()
      return { queued: true }
    }
    if (ids[waiting]) {
      // a saved meal arrived as several entries: Undo after the sync takes back each of them
      ops.push(...arrived(op, waiting, ids[waiting]))
      save()
      return synthetic(op)
    }
    if (!orig) return { queued: true } // its request was refused: nothing left to change
  }
  ops.push(op)
  save()
  return synthetic(op)
}

/** What the caller gets back instead of the server's answer. */
function synthetic(op: Op) {
  const p = op.preview
  if (p?.kind === 'entry') return { queued: true, entry: pendingEntry(op.id, p) }
  // enough for Undo, also of a copied day or meal: once it has arrived, that takes back each of its entries
  if (p?.kind === 'duplicate' || op.path === '/api/v1/diary/copy') return { queued: true, entry: { id: PENDING + op.id } }
  return { queued: true }
}

function scale(n: NutrientMap, f: number): NutrientMap {
  const out: NutrientMap = {}
  for (const [k, v] of Object.entries(n)) if (typeof v === 'number') out[k as keyof NutrientMap] = v * f
  return out
}

/** A preview for a new diary entry, worked out from the request body where it can be. */
export function entryPreview(body: Record<string, unknown>, extra?: { name?: string; nutrients?: NutrientMap }): Preview | undefined {
  const date = body.date as string
  const mealSlot = body.mealSlot as string
  const amount = Number(body.amount)
  const unit = String(body.unit)
  const custom = body.custom as { name: string; nutrients: NutrientMap } | undefined
  const snap = body.snapshot as { name: string; brand?: string | null; basisUnit: 'g' | 'ml' | 'serving'; nutrients: NutrientMap; servings?: never[]; defaultServingId?: string | null } | undefined
  let nutrients = extra?.nutrients
  let name = extra?.name
  // a drink logged as "1 glass" or "1 can" counts toward the water goal right away, not only
  // once the server has answered: the ml come from the unit or from the serving's size
  let ml: number | undefined = (VOLUME_UNITS as Record<string, number>)[unit] ? amount * (VOLUME_UNITS as Record<string, number>)[unit] : undefined
  if (custom) {
    nutrients ??= scale(custom.nutrients, amount)
    name ??= custom.name
  } else if (snap) {
    try {
      const r = nutrientsFor({ basisUnit: snap.basisUnit, nutrients: snap.nutrients, servings: snap.servings ?? [], defaultServingId: snap.defaultServingId ?? null }, { amount, unit })
      nutrients ??= r.nutrients
      if (ml === undefined && r.equivalent?.unit === 'ml') ml = r.equivalent.quantity
    } catch {
      nutrients ??= {}
    }
    name ??= snap.name
  }
  if (!date || !mealSlot || !name) return undefined
  return { kind: 'entry', date, mealSlot, name, brand: snap?.brand ?? null, amount, unit, nutrients: nutrients ?? {}, ml }
}

function pendingEntry(id: string, p: Extract<Preview, { kind: 'entry' }>): Entry & { ml: number; pending: true } {
  return {
    id: PENDING + id,
    date: p.date,
    mealSlot: p.mealSlot,
    foodId: null,
    recipeId: null,
    // a planned meal logged offline counts as eaten right away
    savedMealId: p.savedMealId ?? null,
    sourceKind: 'pending',
    name: p.name,
    brand: p.brand ?? null,
    amount: p.amount,
    unit: p.unit,
    equivalentQuantity: null,
    equivalentUnit: null,
    nutrients: p.nutrients,
    nutrientFlags: {},
    estimated: false,
    snapshot: { foodId: null, source: 'pending', name: p.name, brand: p.brand ?? null, basisUnit: 'serving', nutrients: p.nutrients, flags: {}, density: null, servings: [], defaultServingId: null },
    ml: p.ml ?? 0,
    pending: true,
  } as unknown as Entry & { ml: number; pending: true }
}

// ----------------------------------------------------------------- overlays --

/** The cached answer for `path` with the waiting writes applied on top. */
export function overlay(path: string, data: unknown): unknown {
  if (!ops.length || !data) return data
  const day = /^\/api\/v1\/diary\/(\d{4}-\d{2}-\d{2})$/.exec(path)
  if (day) return overlayDay(data as Day)
  const stack = /^\/api\/v1\/stack\?date=(\d{4}-\d{2}-\d{2})/.exec(path)
  if (stack) return overlayStack(data as { items: StackItem[] }, stack[1])
  if (/^\/api\/v1\/fasts(\?(?!.*\bbefore=).*)?$/.test(path)) return overlayFasts(data as FastsAnswer)
  return data
}

/** A fast started or ended offline, and food logged offline that ends an automatic one. */
function overlayFasts(src: FastsAnswer): FastsAnswer {
  let out = src
  for (const op of ops) {
    const p = op.preview
    if (p?.kind === 'fast-start') {
      const fast = { id: PENDING + op.id, startedAt: p.startedAt, endedAt: p.endedAt, goalHours: p.goalHours, note: null, auto: false }
      if (p.endedAt) out = { ...out, items: [fast, ...out.items].sort((a, b) => Date.parse(b.startedAt) - Date.parse(a.startedAt)) }
      else if (!out.running) out = { ...out, running: fast, lastMealAt: null, ateAt: null }
    } else if (p?.kind === 'fast-end' && out.running) {
      out = { ...out, running: null, ateAt: null, items: [{ ...out.running, endedAt: p.endedAt }, ...out.items] }
    } else if (p?.kind === 'entry' && p.date === localISO(new Date(op.at)) && breaksFast(p.nutrients.energy, p.mealSlot === 'drinks' || !!p.ml)) {
      const at = new Date(op.at).toISOString()
      if (out.running?.auto) out = { ...out, running: null, items: [{ ...out.running, endedAt: at }, ...out.items], lastMealAt: at }
      else if (!out.running) out = { ...out, lastMealAt: at }
    }
  }
  return out
}

function overlayDay(src: Day): Day {
  const meals = src.meals.map((m) => ({ ...m, entries: [...m.entries] }))
  let drinks = [...src.drinks.entries]
  let changed = false
  const find = (id: string) => meals.flatMap((m) => m.entries).find((e) => e.id === id) ?? drinks.find((e) => e.id === id)
  const put = (e: Entry & { ml?: number }) => {
    if (e.mealSlot === 'drinks') drinks.push({ ...e, ml: e.ml ?? (e.unit === 'ml' ? e.amount : 0) })
    else {
      let m = meals.find((x) => x.id === e.mealSlot)
      if (!m) meals.push((m = { id: e.mealSlot, name: e.mealSlot, entries: [], subtotal: src.meals[0]?.subtotal }))
      m.entries.push(e)
    }
  }
  for (const op of ops) {
    const p = op.preview
    if (!p) continue
    if (p.kind === 'entry' && p.date === src.date) {
      put(pendingEntry(op.id, p))
      changed = true
    } else if (p.kind === 'remove') {
      const before = drinks.length + meals.reduce((a, m) => a + m.entries.length, 0)
      for (const m of meals) m.entries = m.entries.filter((e) => e.id !== p.id)
      drinks = drinks.filter((e) => e.id !== p.id)
      changed ||= before !== drinks.length + meals.reduce((a, m) => a + m.entries.length, 0)
    } else if (p.kind === 'duplicate') {
      const e = find(p.id)
      if (e) {
        put({ ...e, id: PENDING + op.id, pending: true } as Entry)
        changed = true
      }
    } else if (p.kind === 'patch') {
      const e = find(p.id)
      if (e) {
        const f = p.amount && (p.unit ?? e.unit) === e.unit ? p.amount / e.amount : 1
        const next = { ...e, amount: p.amount ?? e.amount, nutrients: p.custom ? scale(p.custom.nutrients, p.amount ?? e.amount) : scale(e.nutrients, f), ...(p.custom ? { name: p.custom.name, snapshot: { ...e.snapshot, name: p.custom.name, nutrients: p.custom.nutrients } } : {}), pending: true } as Entry & { ml?: number }
        if ('ml' in e) next.ml = (e as { ml: number }).ml * f
        if (p.mealSlot && p.mealSlot !== e.mealSlot) {
          for (const m of meals) m.entries = m.entries.filter((x) => x.id !== e.id)
          drinks = drinks.filter((x) => x.id !== e.id)
          put({ ...next, mealSlot: p.mealSlot })
        } else {
          for (const m of meals) m.entries = m.entries.map((x) => (x.id === e.id ? next : x))
          drinks = drinks.map((x) => (x.id === e.id ? (next as typeof x) : x))
        }
        changed = true
      }
    }
  }
  if (!changed) return src
  const sum = (list: Entry[]) => sumNutrients(list.map((e) => ({ nutrients: e.nutrients, flags: e.nutrientFlags })))
  const all = [...meals.flatMap((m) => m.entries), ...drinks]
  const food = sum(all)
  const combined = { ...food, totals: { ...food.totals } }
  for (const [code, v] of Object.entries(src.totals.supplements.totals)) {
    const k = code as keyof typeof combined.totals
    combined.totals[k] = (combined.totals[k] ?? 0) + (v as number)
  }
  return {
    ...src,
    meals: meals.map((m) => ({ ...m, subtotal: sum(m.entries) })),
    // like the server: alcoholic drinks do not count toward the water goal
    // what was drunk with a meal is the server's sum: it stays as it was until the next load
    drinks: { entries: drinks, ml: Math.round(drinks.reduce((a, e) => a + ((e.nutrients.alcohol ?? 0) > 0 ? 0 : (e.ml ?? 0)), 0)) + (src.drinks.mealMl ?? 0), mealMl: src.drinks.mealMl, subtotal: sum(drinks) },
    totals: { ...src.totals, food, combined },
  }
}

function overlayStack(src: { items: StackItem[] }, date: string) {
  const taken = ops.flatMap((o) => (o.preview?.kind === 'intake' && o.preview.date === date ? [o.preview] : []))
  if (!taken.length) return src
  return {
    ...src,
    items: src.items.map((i) => {
      const mine = taken.filter((x) => x.supplementId === i.supplementId)
      if (!mine.length) return i
      const doses = i.today.doses.map((d) => ({ ...d }))
      for (const x of mine) {
        const d = doses.find((d) => !d.taken && (!x.time || d.time === x.time)) ?? doses.find((d) => !d.taken)
        if (d) d.taken = true
      }
      return { ...i, today: { ...i.today, doses, intakeCount: i.today.intakeCount + mine.length } }
    }),
  }
}

// -------------------------------------------------------------------- flush --

let retryAt = 0
let backoff = 5000
let onSynced: (() => void) | null = null
let onFailed: ((label: string, message: string) => void) | null = null
export function onOutbox(synced: () => void, failed: (label: string, message: string) => void) {
  onSynced = synced
  onFailed = failed
}

const area = (o: Op) => /^\/api\/v1\/(diary|saved-meals|intakes|body-weights|fasts)/.exec(o.path)?.[1].replace('saved-meals', 'diary') ?? ''
const copies = (o: Op) => /^\/api\/v1\/diary\/(copy|autoplan)$/.test(o.path)
const entryOf = (o: Op) => /^\/api\/v1\/diary\/entries\/[^/]+/.exec(o.path)?.[0]
/**
 * Must `o`, made after `s`, wait for it? Doses, weights and fasts keep their order (an Undo after a delete, the end after
 * the start). In the diary only what touches the same entry has to, and everything around a copy: a day is copied as it
 * was at that moment.
 */
function waitsFor(o: Op, s: Op): boolean {
  if (o.id === s.id || pendingTarget(o.path) === s.id) return true
  if (area(o) !== area(s)) return false
  if (area(o) !== 'diary' || copies(o) || copies(s)) return true
  const e = entryOf(o)
  return e !== undefined && e === entryOf(s)
}
/** The oldest write that nothing before it holds up, or the newest one. */
function nextFree(stuck: Op[], newest = false): Op | undefined {
  const held = [...stuck]
  let free: Op | undefined
  for (const o of ops) {
    if (!held.some((s) => waitsFor(o, s))) {
      free = o
      if (!newest) return o
    }
    held.push(o)
  }
  return free
}
/** The account is gone: what still waited for it goes too. */
export function forgetOutbox() {
  if (!user) return
  ops = []
  ids = {}
  try {
    localStorage.removeItem(key())
    localStorage.removeItem(idsKey())
  } catch {}
  publish()
}

/** Send what is waiting, oldest first. Stops at the first network problem and tries again later. */
export async function flush(force = false): Promise<void> {
  if (syncing || !user) return
  load()
  if (!ops.length) return
  if (!force && Date.now() < retryAt) return
  if (!serverReachable()) return
  const locks = typeof navigator !== 'undefined' ? (navigator as Navigator & { locks?: LockManager }).locks : undefined
  if (locks) await locks.request(`on-outbox:${user}`, { ifAvailable: true }, (lock) => (lock ? send() : undefined))
  else await send()
}

async function send(): Promise<void> {
  syncing = true
  lastError = null
  publish()
  let sent = 0
  // the server failed on these: they stay, and what has nothing to do with them goes on
  const stuck: Op[] = []
  const later = () => {
    if (sent) backoff = 5000
    retryAt = Date.now() + backoff
    // try again on its own once the wait is over, not only on the next 20 s tick
    setTimeout(() => void flush(), backoff + 50)
    backoff = Math.min(backoff * 2, 120_000)
  }
  const release = (id: string) => {
    load()
    ops = ops.map((o) => (o.id === id ? { ...o, sending: false, tried: true } : o))
    save()
  }
  try {
    for (;;) {
      load()
      const next = nextFree(stuck, stuck.length > 2 && !sent)
      if (!next) break
      let op = next
      // a write about an entry that was sent meanwhile: use its real id, or drop it if it never made it
      const waiting = pendingTarget(op.path)
      if (waiting) {
        if (!ids[waiting]) {
          ops = ops.filter((o) => o.id !== op.id)
          save()
          continue
        }
        const now = arrived(op, waiting, ids[waiting])
        ops = ops.flatMap((o) => (o.id === op.id ? now : [o]))
        save()
        if (!now.length) continue
        op = now[0]
      }
      ops = ops.map((o) => (o.id === op.id ? { ...op, sending: true } : o))
      save()
      let res: Response
      try {
        res = await apiFetch(op.path, {
          method: op.method,
          headers: { accept: 'application/json', 'idempotency-key': op.id, 'x-outbox-user': user ?? '', [QUEUED_HEADER]: String(Math.max(0, Date.now() - op.at)), ...(op.body !== undefined ? { 'content-type': 'application/json' } : {}) },
          body: op.body !== undefined ? JSON.stringify(op.body) : undefined,
          credentials: 'same-origin',
          signal: AbortSignal.timeout(15000),
        })
      } catch {
        release(op.id)
        later()
        return
      }
      const data = (await res.json().catch(() => null)) as { entry?: { id?: string }; entries?: { id: string }[]; error?: { code?: string; message?: string } } | null
      const code = data?.error?.code
      // signed out, or signed in as someone else in another tab: keep it for its own account
      if (res.status === 401 || code === 'wrong_account') {
        release(op.id)
        return
      }
      if (res.status >= 500 || res.status === 429 || code === 'in_progress') {
        lastError = `HTTP ${res.status}`
        release(op.id)
        // an error of openNutrition itself can be about this one write; when neither the first ones nor the newest gets
        // through, it is not
        if (res.status >= 500 && typeof code === 'string' && (sent > 0 || stuck.length < 3)) {
          stuck.push(op)
          continue
        }
        later()
        return
      }
      load()
      if (res.ok) foodSent(op)(true)
      ops = ops.filter((o) => o.id !== op.id)
      const created = res.ok ? (data?.entry?.id ?? data?.entries?.map((e) => e.id).join(',')) : undefined
      if (created) {
        ids[op.id] = created
        ops = ops.flatMap((o) => (pendingTarget(o.path) === op.id || (o.preview && 'id' in o.preview && o.preview.id === PENDING + op.id) ? arrived(o, op.id, created) : [o]))
      }
      // a delete of something already gone is done, so is a dose already logged (from a
      // notification); any other refusal will not get better by retrying
      if (!res.ok && !(op.method === 'DELETE' && res.status === 404) && code !== 'already_taken') onFailed?.(op.label ?? '', data?.error?.message ?? `HTTP ${res.status}`)
      sent++
      save()
    }
    if (stuck.length) later()
    else backoff = 5000
  } finally {
    syncing = false
    publish()
    if (sent) onSynced?.()
  }
}

if (typeof window !== 'undefined') {
  // another tab changed the queue: show it here too
  window.addEventListener('storage', (e) => {
    if (user && (e.key === key() || e.key === idsKey())) {
      load()
      publish()
    }
  })
  window.addEventListener('online', () => void flush(true))
  window.addEventListener('focus', () => void flush())
  document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void flush())
  setInterval(() => void flush(), 20_000)
}

// -------------------------------------------------------------------- state --

let snap = { pending: 0, syncing: false, error: null as string | null }
export const outboxSnapshot = () => snap
export function subscribeOutbox(cb: () => void) {
  subs.add(cb)
  return () => {
    subs.delete(cb)
  }
}
