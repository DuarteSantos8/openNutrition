// runOnce: the idempotency rules of once(), usable without an HTTP request (the MCP tools use it).
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { and, eq, sql } from 'drizzle-orm'
import { freshDb, signUp } from '../helpers'
import { loggedDb } from '../mcp-helpers'
import type { Db } from '@/db'
import { diaryEntries, idempotencyKeys } from '@/db/schema'
import { once, runOnce } from '@/server/idempotency'

let h: Awaited<ReturnType<typeof freshDb>>
let userId: string
let other: string

beforeAll(async () => {
  h = await freshDb()
  userId = (await signUp('idem')).id
  other = (await signUp('idem-other')).id
})
afterAll(() => h.close())
afterEach(() => {
  vi.useRealTimers()
})

const soup = { foodId: null, source: 'custom', sourceId: null, name: 'Atomic soup', brand: null, basisUnit: 'serving' as const, nutrients: { energy: 100 }, flags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, license: null, attribution: null, capturedFrom: null }
const logSoup = (tx: Db, date: string) => tx.insert(diaryEntries).values({ userId, date, mealSlot: 'lunch', name: 'Atomic soup', amount: 1, unit: 'serving', sourceKind: 'custom', nutrients: { energy: 100 }, snapshot: soup })
const soupsOn = async (date: string) => h.db.select().from(diaryEntries).where(and(eq(diaryEntries.userId, userId), eq(diaryEntries.date, date)))

/** `db` whose transaction() first calls `before` (or marks in `seen` where a transaction opens) */
function onTransaction(db: Db, before: () => unknown): Db {
  return new Proxy(db, {
    get(target, prop, receiver) {
      if (prop !== 'transaction') return Reflect.get(target, prop, receiver)
      return async (...a: Parameters<typeof target.transaction>) => {
        await before()
        return target.transaction(...a)
      }
    },
  }) as Db
}

const keyRow = async (user: string, key: string) => (await h.db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, user), eq(idempotencyKeys.key, key))).limit(1))[0]

/** A trigger that refuses to store any answer (every update of idempotency_keys fails). */
async function withStoreFailing<T>(fn: () => Promise<T>): Promise<T> {
  await h.db.execute(sql`create or replace function test_refuse_store() returns trigger language plpgsql as $$ begin raise exception 'store refused'; end $$`)
  await h.db.execute(sql`create trigger test_refuse_store before update on idempotency_keys for each row execute function test_refuse_store()`)
  try {
    return await fn()
  } finally {
    await h.db.execute(sql`drop trigger if exists test_refuse_store on idempotency_keys`)
    await h.db.execute(sql`drop function if exists test_refuse_store()`)
  }
}

describe('runOnce', () => {
  it('runs once and replays the stored answer for the same key', async () => {
    let runs = 0
    const fn = async () => ({ status: 201, body: { n: ++runs } })
    const a = await runOnce(h.db, userId, 'mcp:test:k1', fn)
    const b = await runOnce(h.db, userId, 'mcp:test:k1', fn)
    expect(a).toEqual({ status: 201, body: { n: 1 }, replayed: false })
    expect(b).toEqual({ status: 201, body: { n: 1 }, replayed: true })
    expect(runs).toBe(1)
  })

  it('keeps keys per user', async () => {
    const r = await runOnce(h.db, other, 'mcp:test:k1', async () => ({ status: 200, body: 'mine' }))
    expect(r.replayed).toBe(false)
    expect(r.body).toBe('mine')
  })

  it('lets only one of two concurrent calls with the same key run', async () => {
    let runs = 0
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slow = async () => {
      runs++
      await gate
      return { status: 201, body: 'done' }
    }
    const first = runOnce(h.db, userId, 'mcp:test:k2', slow)
    await new Promise((r) => setTimeout(r, 20))
    await expect(runOnce(h.db, userId, 'mcp:test:k2', slow)).rejects.toMatchObject({ status: 409, code: 'in_progress' })
    release()
    await first
    expect(runs).toBe(1)
  })

  it('forgets a failed attempt so a retry can succeed', async () => {
    await expect(runOnce(h.db, userId, 'mcp:test:k3', async () => { throw new Error('boom') })).rejects.toThrow('boom')
    const r = await runOnce(h.db, userId, 'mcp:test:k3', async () => ({ status: 200, body: 'ok' }))
    expect(r).toEqual({ status: 200, body: 'ok', replayed: false })
  })

  it('does not store a non-2xx answer', async () => {
    await runOnce(h.db, userId, 'mcp:test:k4', async () => ({ status: 400, body: 'no' }))
    const r = await runOnce(h.db, userId, 'mcp:test:k4', async () => ({ status: 200, body: 'yes' }))
    expect(r.body).toBe('yes')
  })
  it('an Idempotency-Key that looks like an assistant\'s key never replays the assistant\'s answer on a REST route', async () => {
    await runOnce(h.db, userId, 'mcp:log_quick_entry:abcdefgh', async () => ({ status: 200, body: { from: 'mcp' } }))
    const req = new Request('http://localhost/api/v1/diary/entries', { method: 'POST', headers: { 'idempotency-key': 'mcp:log_quick_entry:abcdefgh' } })
    const res = await once(req, h.db, userId, async () => new Response(JSON.stringify({ from: 'rest' }), { status: 201 }))
    expect(await res.json()).toEqual({ from: 'rest' })
  })

  it('a reservation freed between the conflict and the look-up is taken again, not skipped', async () => {
    const key = 'mcp:test:freed'
    await h.db.insert(idempotencyKeys).values({ userId, key, status: 0, response: null })
    // the first attempt finishes (and frees the key) right after this call's insert met it
    let freed = false
    const db = new Proxy(h.db, {
      get(target, prop, receiver) {
        if (prop !== 'insert') return Reflect.get(target, prop, receiver)
        return (table: typeof idempotencyKeys) => {
          const ins = target.insert(table)
          return new Proxy(ins, {
            get(t, p, r) {
              if (p !== 'values') return Reflect.get(t, p, r)
              return (v: typeof idempotencyKeys.$inferInsert) => {
                const conflict = t.values(v).onConflictDoNothing()
                return {
                  onConflictDoNothing: () => ({
                    returning: async () => {
                      const rows = await conflict.returning()
                      if (!rows.length && !freed) {
                        freed = true
                        await h.db.delete(idempotencyKeys).where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)))
                      }
                      return rows
                    },
                  }),
                }
              }
            },
          })
        }
      },
    }) as Db
    let inside: number | undefined
    const r = await runOnce(db, userId, key, async () => {
      inside = (await keyRow(userId, key))?.status
      return { status: 200, body: 'ok' }
    })
    expect(freed).toBe(true)
    expect(inside).toBe(0)
    expect(r).toEqual({ status: 200, body: 'ok', replayed: false })
    expect((await keyRow(userId, key))?.status).toBe(200)
  })

  it('only one of two retries takes over a stale reservation', async () => {
    const key = 'mcp:test:stale'
    await h.db.insert(idempotencyKeys).values({ userId, key, status: 0, response: null, createdAt: new Date(Date.now() - 3 * 60_000) })
    let runs = 0
    const run = async () => {
      runs++
      await new Promise((r) => setTimeout(r, 10))
      return { status: 200, body: 'taken over' }
    }
    const [a, b] = await Promise.allSettled([runOnce(h.db, userId, key, run), runOnce(h.db, userId, key, run)])
    expect(runs).toBe(1)
    const rejected = [a, b].filter((x) => x.status === 'rejected')
    expect(rejected).toHaveLength(1)
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({ status: 409, code: 'in_progress' })
  })

  it('atomic: a failure to store the answer rolls the write back', async () => {
    const key = 'mcp:test:atomic-store'
    const date = '2026-10-01'
    const err: unknown = await withStoreFailing(() =>
      runOnce(
        h.db,
        userId,
        key,
        async (tx) => {
          await logSoup(tx, date)
          return { status: 200, body: {} }
        },
        { atomic: true },
      ).catch((e: unknown) => e),
    )
    // the write itself went through; storing its answer is what failed
    expect(`${err} ${(err as { cause?: unknown })?.cause}`).toMatch(/store refused/)
    expect(await soupsOn(date)).toHaveLength(0)
    expect(await keyRow(userId, key)).toBeUndefined()
  })

  it('atomic: an error after the answer was stored never deletes the stored answer', async () => {
    const key = 'mcp:test:atomic-after-commit'
    // the transaction commits (change and answer saved), then the caller sees an error: a lost reply
    const db = new Proxy(h.db, {
      get(target, prop, receiver) {
        if (prop !== 'transaction') return Reflect.get(target, prop, receiver)
        return async (...a: Parameters<typeof target.transaction>) => {
          await target.transaction(...a)
          throw new Error('connection dropped after commit')
        }
      },
    }) as Db
    let runs = 0
    await expect(runOnce(db, userId, key, async () => ({ status: 200, body: ++runs }), { atomic: true })).rejects.toThrow(/after commit/)
    expect(await keyRow(userId, key)).toMatchObject({ status: 200, response: 1 })
    const retry = await runOnce(h.db, userId, key, async () => ({ status: 200, body: ++runs }), { atomic: true })
    expect(retry).toEqual({ status: 200, body: 1, replayed: true })
    expect(runs).toBe(1)
  })

  it('atomic: a second call while the first runs gets in_progress, not a wait', async () => {
    // A query outside an open transaction waits for it on PGlite, so the second call is made at
    // the moment the first opens its transaction: its key is already taken (and committed) then.
    const key = 'mcp:test:atomic-busy'
    let second: Promise<unknown> | undefined
    const db = new Proxy(h.db, {
      get(target, prop, receiver) {
        if (prop !== 'transaction') return Reflect.get(target, prop, receiver)
        return async (...a: Parameters<typeof target.transaction>) => {
          second ??= runOnce(h.db, userId, key, async () => ({ status: 200, body: 'second' }), { atomic: true }).catch((e: unknown) => e)
          await second
          return target.transaction(...a)
        }
      },
    }) as Db
    let runs = 0
    const r = await runOnce(db, userId, key, async () => ({ status: 200, body: ++runs }), { atomic: true })
    expect(second).toBeDefined()
    expect(await second).toMatchObject({ status: 409, code: 'in_progress' })
    expect(r).toEqual({ status: 200, body: 1, replayed: false })
    expect(runs).toBe(1)
  })

  it('atomic: a retry cannot take over a reservation whose change is still running', async () => {
    const key = 'mcp:test:atomic-running'
    const { db: logged, seen } = loggedDb(h.db)
    const db = onTransaction(logged, () => seen.push('-- begin'))
    vi.useFakeTimers({ toFake: ['Date'] })
    let runs = 0
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    let started!: () => void
    const running = new Promise<void>((r) => (started = r))
    const first = runOnce(
      db,
      userId,
      key,
      async (tx) => {
        runs++
        await tx.execute(sql`select 'the change runs'`)
        started()
        await gate
        return { status: 200, body: 'first' }
      },
      { atomic: true },
    )
    await running
    // the first change runs past the age at which a reservation counts as left behind
    vi.setSystemTime(Date.now() + 3 * 60_000)
    const second = runOnce(h.db, userId, key, async () => ({ status: 200, body: `second ${++runs}` }), { atomic: true })
    await new Promise((r) => setTimeout(r, 20))
    expect(runs).toBe(1)
    release()
    expect(await first).toEqual({ status: 200, body: 'first', replayed: false })
    expect(await second).toEqual({ status: 200, body: 'first', replayed: true })
    expect(runs).toBe(1)
    // PGlite makes the second call wait for the whole transaction anyway; on PostgreSQL its takeover
    // waits because the transaction locks the reservation (after the person's row) before the change
    const begin = seen.indexOf('-- begin')
    const person = seen.findIndex((q, i) => i > begin && /from "users".*for no key update/i.test(q))
    const reservation = seen.findIndex((q, i) => i > begin && /from "idempotency_keys".*for update/i.test(q))
    const change = seen.findIndex((q) => /select 'the change runs'/.test(q))
    expect(begin).toBeGreaterThanOrEqual(0)
    expect(person).toBe(begin + 1)
    expect(reservation).toBe(begin + 2)
    expect(change).toBeGreaterThan(reservation)
  })

  it('atomic: a reservation taken over before the transaction began is not run again', async () => {
    const key = 'mcp:test:atomic-overtaken'
    let runs = 0
    let second: unknown
    // between the reservation and its transaction, the first call stalls past the stale age and a
    // retry takes the key over and finishes
    const db = onTransaction(h.db, async () => {
      if (second) return
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(Date.now() + 3 * 60_000)
      second = await runOnce(h.db, userId, key, async () => ({ status: 200, body: `run ${++runs}` }), { atomic: true })
    })
    const err = await runOnce(db, userId, key, async () => ({ status: 200, body: `run ${++runs}` }), { atomic: true }).catch((e: unknown) => e)
    expect(second).toEqual({ status: 200, body: 'run 1', replayed: false })
    expect(err).toMatchObject({ status: 409, code: 'in_progress' })
    expect(runs).toBe(1)
    expect(await keyRow(userId, key)).toMatchObject({ status: 200, response: 'run 1' })
    expect(await runOnce(h.db, userId, key, async () => ({ status: 200, body: `run ${++runs}` }), { atomic: true })).toEqual({ status: 200, body: 'run 1', replayed: true })
  })

  it('atomic: completion fails when the reservation is no longer ours', async () => {
    const key = 'mcp:test:atomic-lost'
    const date = '2026-10-02'
    const err = await runOnce(
      h.db,
      userId,
      key,
      async (tx) => {
        await logSoup(tx, date)
        // the reservation is gone by the time the change is done (as after a takeover)
        await tx.delete(idempotencyKeys).where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key)))
        return { status: 200, body: {} }
      },
      { atomic: true },
    ).catch((e: unknown) => e)
    expect(err).toMatchObject({ status: 409, code: 'in_progress' })
    expect(await soupsOn(date)).toHaveLength(0)
    expect(await keyRow(userId, key)).toBeUndefined()
  })
})
