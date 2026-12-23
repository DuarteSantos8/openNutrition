// Body weight and measurements from openGym. The link uses openGym's own pairing: the user creates a pairing
// code in openGym (Settings, Account, "Pair the mobile app"), enters it here, and this server
// redeems it for the session token a paired phone would get. With it, sync reads the openGym
// state and copies the weigh-ins into body_weights and the tape into body_measurements, both as
// source 'opengym'. Rules: a value you entered here yourself is never overwritten; imported rows
// follow openGym (changed values are updated, entries removed there are removed here). openGym is never written to.

import { PLAN_DAYS } from '@/lib/dayTargets'
import type { MeasureKind } from '@/lib/measurements'
import { LIFTS, e1rm, type LiftBest } from '@/lib/training'
import { and, eq, inArray } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { bodyMeasurements, bodyWeights, opengymLinks, users, type OpenGymWorkout } from '@/db/schema'
import { config } from '@/server/config'
import { HttpError } from '@/server/http'

const TIMEOUT = 6000
const STALE_MS = 3 * 60 * 60 * 1000

export const connectSchema = z.object({
  baseUrl: z.string().trim().max(300),
  code: z.string().trim().min(6).max(16),
})

export function normalizeBase(raw: string): string {
  let s = raw.trim()
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s
  let u: URL
  try {
    u = new URL(s)
  } catch {
    throw new HttpError(400, 'invalid_url', 'That does not look like a web address')
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new HttpError(400, 'invalid_url', 'Use an http(s) address')
  // in production only https (an openGym server is public or behind TLS anyway), so the
  // server cannot be pointed at plain-http services on its own network
  if (u.protocol !== 'https:' && process.env.NODE_ENV === 'production' && u.origin !== safeConfigured()) throw new HttpError(400, 'invalid_url', 'Use an https address')
  return u.origin
}

async function get(url: string, init: RequestInit = {}): Promise<Response> {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT), redirect: 'error' })
  } catch {
    throw new HttpError(502, 'opengym_unreachable', 'openGym did not answer')
  }
}

/** True when the server at `base` answers like an openGym API (public health + config shape). */
function safeConfigured(): string | null {
  try {
    return config().OPENGYM_URL ? new URL(config().OPENGYM_URL!.includes('://') ? config().OPENGYM_URL! : 'https://' + config().OPENGYM_URL).origin : null
  } catch {
    return null
  }
}

export async function isOpenGym(base: string): Promise<boolean> {
  try {
    const [h, c] = await Promise.all([get(base + '/api/health'), get(base + '/api/config')])
    if (!h.ok || !c.ok) return false
    const health = (await h.json()) as Record<string, unknown>
    const cfg = (await c.json()) as Record<string, unknown>
    return health.ok === true && typeof health.users === 'number' && 'writable' in health && typeof cfg.invite_only === 'boolean'
  } catch {
    return false
  }
}

/** Where openGym probably lives: OPENGYM_URL, then gym./opengym. next to this server's own domain. */
export function candidates(appUrl = config().APP_URL, configured = config().OPENGYM_URL): string[] {
  const out: string[] = []
  if (configured) out.push(configured)
  try {
    const host = new URL(appUrl).hostname
    // an IP address has no domain to put gym. in front of (192.168.1.20 gave https://gym.168.1.20, #28)
    const isIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[')
    const parts = host.split('.')
    const domain = parts.length > 2 ? parts.slice(1).join('.') : host
    if (!isIp && domain.includes('.')) out.push(`https://gym.${domain}`, `https://opengym.${domain}`, `https://app.opengym.ch`)
  } catch {}
  // a guess that is no valid address is left out, never an error for the whole request
  const ok: string[] = []
  for (const u of out) {
    try {
      ok.push(normalizeBase(u))
    } catch {}
  }
  return [...new Set(ok)]
}

export async function discover(): Promise<string | null> {
  for (const base of candidates()) if (await isOpenGym(base)) return base
  return null
}

export async function status(db: Db, userId: string) {
  const [link] = await db.select().from(opengymLinks).where(eq(opengymLinks.userId, userId))
  if (!link) return { linked: false as const, suggestion: candidates()[0] ?? null }
  return { linked: true as const, baseUrl: link.baseUrl, remoteName: link.remoteName, lastSyncAt: link.lastSyncAt, lastError: link.lastError, imported: link.imported }
}

export async function connect(db: Db, userId: string, input: z.infer<typeof connectSchema>) {
  const base = normalizeBase(input.baseUrl)
  if (!(await isOpenGym(base))) throw new HttpError(400, 'not_opengym', 'No openGym server found at this address')
  const r = await get(base + '/api/pair/redeem', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: input.code.toUpperCase().replace(/\s+/g, '') }) })
  if (!r.ok) throw new HttpError(400, 'pair_invalid', 'openGym did not accept this code. Codes work once and for 5 minutes.')
  const body = (await r.json()) as { token?: string; user?: { name?: string } }
  if (!body.token) throw new HttpError(502, 'pair_invalid', 'openGym sent no token')
  const values = { userId, baseUrl: base, token: body.token, remoteName: body.user?.name ?? null, lastError: null, lastSyncAt: null, imported: 0 }
  await db.insert(opengymLinks).values(values).onConflictDoUpdate({ target: opengymLinks.userId, set: values })
  // a sync still running belongs to the link this one replaces: let it end, then read the new one
  await inFlight.get(userId)?.catch(() => {})
  return sync(db, userId)
}

export async function disconnect(db: Db, userId: string, removeImported: boolean) {
  // the link row is what a running sync locks before it writes (runSync): either it finished and its rows
  // go here, or it finds the link gone and writes nothing
  await db.transaction(async (tx) => {
    await tx.delete(opengymLinks).where(eq(opengymLinks.userId, userId))
    if (!removeImported) return
    await tx.delete(bodyWeights).where(and(eq(bodyWeights.userId, userId), eq(bodyWeights.source, 'opengym')))
    await tx.delete(bodyMeasurements).where(and(eq(bodyMeasurements.userId, userId), eq(bodyMeasurements.source, 'opengym')))
  })
}

interface Remote {
  state: {
    bodyweight?: { d?: unknown; w?: unknown }[]
    measurements?: unknown
    unit?: unknown
    targetW?: unknown
    workouts?: { d?: unknown; name?: unknown; start?: unknown; end?: unknown; prs?: unknown; entries?: { id?: unknown; sets?: { done?: unknown; w?: unknown; r?: unknown; phase?: unknown }[] }[] }[]
    customEx?: { id?: unknown; name?: unknown }[]
    routines?: { id?: unknown; name?: unknown }[]
    week?: Record<string, unknown>
    dayPlan?: Record<string, unknown>
  } | null
}

/** Completed workouts as day summaries (the last 400 days), newest last. */
export function remoteWorkouts(data: Remote, today = new Date().toISOString().slice(0, 10)): OpenGymWorkout[] {
  const cutoff = new Date(Date.parse(today + 'T12:00:00Z') - 400 * 86_400_000).toISOString().slice(0, 10)
  const out: OpenGymWorkout[] = []
  const lb = data.state?.unit === 'lb'
  const own = new Map<string, string>()
  for (const c of data.state?.customEx ?? []) if (typeof c?.id === 'string' && typeof c.name === 'string' && c.name.trim()) own.set(c.id, c.name.trim().slice(0, 60))
  for (const w of data.state?.workouts ?? []) {
    if (typeof w?.d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(w.d) || w.d < cutoff) continue
    const minutes = typeof w.start === 'number' && typeof w.end === 'number' && w.end > w.start ? Math.round((w.end - w.start) / 60_000) : null
    let sets = 0
    let volume = 0
    const best = new Map<string, LiftBest>()
    for (const e of w.entries ?? []) {
      const id = typeof e?.id === 'string' ? e.id : null
      const key = id ? (LIFTS[id] ?? null) : null
      const name = id && !key ? (own.get(id) ?? null) : null
      for (const x of e?.sets ?? []) {
        if (x?.done === false) continue
        sets++
        // working sets only: warm-ups are not training volume and not a strength estimate
        if (x?.phase === 'warmup' || typeof x?.w !== 'number' || typeof x?.r !== 'number') continue
        const kg = lb ? x.w * 0.45359237 : x.w
        if (!(kg > 0) || !(x.r > 0) || kg > 1000 || x.r > 100) continue
        volume += kg * x.r
        const est = id && (key || name) ? e1rm(kg, x.r) : null
        if (est && id && est > (best.get(id)?.e1rm ?? 0)) best.set(id, { id, key, name, e1rm: Math.round(est * 10) / 10 })
      }
    }
    out.push({
      d: w.d,
      name: typeof w.name === 'string' && w.name.trim() ? w.name.trim().slice(0, 60) : 'Workout',
      minutes: minutes && minutes < 600 ? minutes : null,
      sets,
      prs: Array.isArray(w.prs) ? w.prs.length : 0,
      ...(volume > 0 ? { volumeKg: Math.round(volume) } : {}),
      ...(best.size ? { lifts: [...best.values()] } : {}),
      ...(typeof w.end === 'number' && w.end > 0 ? { endMs: w.end } : {}),
    })
  }
  return out.sort((a, b) => a.d.localeCompare(b.d))
}

/** What openGym plans for the next two weeks: a day override, else the weekly plan. */
export function remotePlan(data: Remote, today = new Date().toISOString().slice(0, 10)): Record<string, string> {
  const names = new Map((data.state?.routines ?? []).filter((r) => typeof r?.id === 'string').map((r) => [r.id as string, typeof r.name === 'string' ? r.name.slice(0, 60) : 'Workout']))
  const plan: Record<string, string> = {}
  for (let i = 0; i < PLAN_DAYS; i++) {
    const date = new Date(Date.parse(today + 'T12:00:00Z') + i * 86_400_000)
    const iso = date.toISOString().slice(0, 10)
    // openGym keeps one routine id per day in old states and a list of them since 1.3.6
    const ids = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [])
    const over = ids(data.state?.dayPlan?.[iso])
    const day = over.length ? over : ids(data.state?.week?.[String(date.getUTCDay())])
    const known = day.filter((id) => names.has(id)).map((id) => names.get(id)!)
    if (known.length) plan[iso] = known.join(' + ').slice(0, 80)
    else if (day.includes('rest')) plan[iso] = 'rest'
  }
  return plan
}

/** openGym's weight goal (settings `targetW`, in the account's unit) in kg, or null when unset. */
export function remoteGoal(data: Remote): number | null {
  const w = data.state?.targetW
  if (typeof w !== 'number' || !(w > 0)) return null
  const kg = data.state?.unit === 'lb' ? w * 0.45359237 : w
  return kg >= 20 && kg <= 400 ? Math.round(kg * 10) / 10 : null
}

/** A day the database takes as a date: 2026-02-30 has the right shape, and would fail the whole sync. */
function isDay(d: unknown): d is string {
  if (typeof d !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(d) || d < '0001') return false
  const t = Date.parse(d + 'T00:00:00Z')
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d
}

/** openGym weigh-ins as one weight per day in kg (the last entry of a day wins). */
export function remoteWeights(data: Remote): Map<string, number> {
  const out = new Map<string, number>()
  const lb = data.state?.unit === 'lb'
  for (const e of data.state?.bodyweight ?? []) {
    if (!isDay(e?.d) || typeof e.w !== 'number' || !(e.w > 0)) continue
    const kg = lb ? e.w * 0.45359237 : e.w
    if (kg < 20 || kg > 400) continue
    out.set(e.d, Math.round(kg * 100) / 100)
  }
  return out
}

/** Where each kind comes from in an openGym check-in. Limbs are measured on both sides there, one value here. */
const MEASURE_FROM: Record<MeasureKind, string[]> = {
  waist: ['waist'],
  hips: ['hips'],
  chest: ['chest'],
  neck: ['neck'],
  arm: ['upperArmLeft', 'upperArmRight'],
  thigh: ['thighLeft', 'thighRight'],
  bodyFat: ['bodyFat'],
}

export interface RemoteMeasurement {
  date: string
  kind: MeasureKind
  value: number
}

/**
 * openGym check-ins as one value per day and kind, keyed `date|kind`. openGym stores centimetres and
 * percent whatever the account displays, so nothing is converted. Left and right are averaged; with
 * one side measured, that side counts. Null when the state has no measurements list at all (an openGym
 * from before it had them), which is not the same as an empty one.
 */
export function remoteMeasurements(data: Remote): Map<string, RemoteMeasurement> | null {
  const list = data.state?.measurements
  if (!Array.isArray(list)) return null
  const out = new Map<string, RemoteMeasurement>()
  for (const e of list as (Record<string, unknown> | null)[]) {
    if (!e || !isDay(e.d)) continue
    for (const [kind, keys] of Object.entries(MEASURE_FROM) as [MeasureKind, string[]][]) {
      const max = kind === 'bodyFat' ? 75 : 400
      const known = keys.map((k) => e[k]).filter((v): v is number => typeof v === 'number' && v > 0 && v <= max)
      if (!known.length) continue
      const value = Math.round((known.reduce((a, b) => a + b, 0) / known.length) * 100) / 100
      out.set(`${e.d}|${kind}`, { date: e.d, kind, value })
    }
  }
  return out
}

const inFlight = new Map<string, Promise<Awaited<ReturnType<typeof runSync>>>>()
const lastAttempt = new Map<string, number>()
const RETRY_MS = 15 * 60 * 1000

/** One sync per user at a time: a second caller waits for the running one. */
export function sync(db: Db, userId: string) {
  const running = inFlight.get(userId)
  if (running) return running
  lastAttempt.set(userId, Date.now())
  const p = runSync(db, userId).finally(() => inFlight.delete(userId))
  inFlight.set(userId, p)
  return p
}

async function runSync(db: Db, userId: string) {
  const [link] = await db.select().from(opengymLinks).where(eq(opengymLinks.userId, userId))
  if (!link) throw new HttpError(404, 'not_linked', 'openGym is not connected')
  const auth = { authorization: `Bearer ${link.token}`, accept: 'application/json' }
  try {
    // a paired token is renewed by /api/me once it is past half its life
    const me = await get(link.baseUrl + '/api/me', { headers: auth })
    if (me.status === 401) throw new HttpError(401, 'opengym_signed_out', 'openGym ended this connection. Pair again.')
    const meBody = (await me.json().catch(() => ({}))) as { token?: string; user?: { name?: string } }
    const token = meBody.token ?? link.token
    const r = await get(link.baseUrl + '/api/data', { headers: { ...auth, authorization: `Bearer ${token}` } })
    if (!r.ok) throw new HttpError(502, 'opengym_error', `openGym answered HTTP ${r.status}`)
    const body = (await r.json()) as Remote
    const remote = remoteWeights(body)
    const result = await db.transaction(async (txRaw) => {
      const tx = txRaw as unknown as Db
      // openGym took a moment to answer: hold the link, and stop if it was removed or replaced meanwhile
      const [held] = await tx.select({ baseUrl: opengymLinks.baseUrl, token: opengymLinks.token }).from(opengymLinks).where(eq(opengymLinks.userId, userId)).for('update')
      if (!held) throw new HttpError(404, 'not_linked', 'openGym is not connected')
      if (held.baseUrl !== link.baseUrl || held.token !== link.token) throw new HttpError(409, 'link_changed', 'The openGym connection changed during the sync. Sync again.')
      await syncGoal(tx, userId, remoteGoal(body))
      const weights = await syncWeights(tx, userId, remote)
      const measurements = await syncMeasurements(tx, userId, remoteMeasurements(body))
      await tx
        .update(opengymLinks)
        .set({ token, remoteName: meBody.user?.name ?? link.remoteName, workouts: remoteWorkouts(body), plan: remotePlan(body), lastSyncAt: new Date(), lastError: null, imported: weights.imported })
        .where(eq(opengymLinks.userId, userId))
      return { changed: weights.changed, removed: weights.removed, measurements }
    })
    return { ...(await status(db, userId)), ...result }
  } catch (e) {
    const msg = e instanceof HttpError ? e.message : 'Sync failed'
    await db.update(opengymLinks).set({ lastError: msg }).where(and(eq(opengymLinks.userId, userId), eq(opengymLinks.token, link.token)))
    throw e
  }
}

// Both writers below ask for `source = 'opengym'` again when they change a row: a value you enter while a
// sync runs turns the row into yours under the same id, and then it is no longer the sync's to touch.

export async function syncWeights(db: Db, userId: string, remote: Map<string, number>) {
  const local = await db.select().from(bodyWeights).where(eq(bodyWeights.userId, userId))
  const byDate = new Map(local.map((w) => [w.date, w]))
  let changed = 0
  for (const [date, kg] of remote) {
    const cur = byDate.get(date)
    if (!cur) {
      const ins = await db.insert(bodyWeights).values({ userId, date, weightKg: kg, source: 'opengym' }).onConflictDoNothing().returning({ id: bodyWeights.id })
      changed += ins.length
    } else if (cur.source === 'opengym' && Math.abs(cur.weightKg - kg) > 0.001) {
      const upd = await db.update(bodyWeights).set({ weightKg: kg }).where(and(eq(bodyWeights.id, cur.id), eq(bodyWeights.source, 'opengym'))).returning({ id: bodyWeights.id })
      changed += upd.length
    }
  }
  const gone = local.filter((w) => w.source === 'opengym' && !remote.has(w.date)).map((w) => w.id)
  const del = gone.length ? await db.delete(bodyWeights).where(and(inArray(bodyWeights.id, gone), eq(bodyWeights.source, 'opengym'))).returning({ id: bodyWeights.id }) : []
  // counted after the writes: a weight entered meanwhile is not an imported one
  const imported = await db.$count(bodyWeights, and(eq(bodyWeights.userId, userId), eq(bodyWeights.source, 'opengym')))
  return { changed, removed: del.length, imported }
}

/** Same rules as the weigh-ins. Returns how many values were added, changed or removed. */
export async function syncMeasurements(db: Db, userId: string, remote: Map<string, RemoteMeasurement> | null): Promise<number> {
  if (!remote) return 0
  const local = await db.select().from(bodyMeasurements).where(eq(bodyMeasurements.userId, userId))
  const byKey = new Map(local.map((m) => [`${m.date}|${m.kind}`, m]))
  let changed = 0
  for (const [key, m] of remote) {
    const cur = byKey.get(key)
    if (!cur) {
      const ins = await db.insert(bodyMeasurements).values({ userId, ...m, source: 'opengym' }).onConflictDoNothing().returning({ id: bodyMeasurements.id })
      changed += ins.length
    } else if (cur.source === 'opengym' && Math.abs(cur.value - m.value) > 0.001) {
      const upd = await db.update(bodyMeasurements).set({ value: m.value }).where(and(eq(bodyMeasurements.id, cur.id), eq(bodyMeasurements.source, 'opengym'))).returning({ id: bodyMeasurements.id })
      changed += upd.length
    }
  }
  const gone = local.filter((m) => m.source === 'opengym' && !remote.has(`${m.date}|${m.kind}`)).map((m) => m.id)
  const del = gone.length ? await db.delete(bodyMeasurements).where(and(inArray(bodyMeasurements.id, gone), eq(bodyMeasurements.source, 'opengym'))).returning({ id: bodyMeasurements.id }) : []
  return changed + del.length
}

/**
 * openGym's weight goal is the one that counts while linked: it replaces the goal here, and
 * clearing it there clears a goal that came from openGym (a goal set here stays).
 */
async function syncGoal(db: Db, userId: string, goalKg: number | null) {
  const [u] = await db.select({ settings: users.settings }).from(users).where(eq(users.id, userId))
  if (!u) return
  const s = u.settings
  if (goalKg !== null && (s.targetWeightKg !== goalKg || s.targetWeightSource !== 'opengym'))
    await db.update(users).set({ settings: { ...s, targetWeightKg: goalKg, targetWeightSource: 'opengym' } }).where(eq(users.id, userId))
  else if (goalKg === null && s.targetWeightSource === 'opengym')
    await db.update(users).set({ settings: { ...s, targetWeightKg: null, targetWeightSource: undefined } }).where(eq(users.id, userId))
}

/** Training days for the diary: completed workouts in a range and the plan from today on. */
export async function training(db: Db, userId: string, from: string, to: string) {
  const [link] = await db.select({ workouts: opengymLinks.workouts, plan: opengymLinks.plan }).from(opengymLinks).where(eq(opengymLinks.userId, userId))
  if (!link) return { linked: false, workouts: [], plan: {} }
  return { linked: true, workouts: link.workouts.filter((w) => w.d >= from && w.d <= to), plan: link.plan }
}

/** Sync quietly when the last one is older than a few hours (used when charts are opened). */
export async function syncIfStale(db: Db, userId: string): Promise<void> {
  const [link] = await db.select({ lastSyncAt: opengymLinks.lastSyncAt, lastError: opengymLinks.lastError }).from(opengymLinks).where(eq(opengymLinks.userId, userId))
  if (!link) return
  if (link.lastSyncAt && Date.now() - link.lastSyncAt.getTime() < STALE_MS) return
  // one is running already: wait for it, so the caller reads what it brings
  const running = inFlight.get(userId)
  if (running) return void (await running.catch(() => {}))
  // after a failed try, wait before the next one, so pages do not stall while openGym is down
  const tried = lastAttempt.get(userId)
  if (tried && Date.now() - tried < RETRY_MS) return
  await sync(db, userId).catch(() => {})
}
