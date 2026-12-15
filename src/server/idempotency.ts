// Idempotency-Key support for the writes the offline outbox retries. The first answer to a key
// is stored and replayed for every repeat, so a request that reached the server before the
// connection dropped never logs the same food twice.
//
// The key is reserved before the write runs (status 0), so two requests with the same key at
// the same moment (two tabs, or a retry while the first is still working) cannot both run:
// the second gets 409 "in_progress" and the outbox simply tries again a little later.
import { and, eq, lt } from 'drizzle-orm'
import type { Db } from '@/db'
import { idempotencyKeys, users } from '@/db/schema'
import { HttpError } from './http'

const KEEP_MS = 7 * 86_400_000
/** a reservation older than this belongs to a request that died with the server */
const STALE_MS = 2 * 60_000

export async function once(req: Request, db: Db, userId: string, run: () => Promise<Response>): Promise<Response> {
  // the outbox says whose write this is: a queue of one account must not land in another one
  // that is now signed in on the same browser
  const owner = req.headers.get('x-outbox-user')
  if (owner && owner !== userId) throw new HttpError(409, 'wrong_account', 'This change belongs to another account')
  const raw = req.headers.get('idempotency-key')?.trim()
  if (!raw) return run()
  if (raw.length > 100) throw new HttpError(400, 'invalid_idempotency_key', 'The Idempotency-Key is too long')
  // A key belongs to one route: the same key sent to another write must not replay this answer
  // there (a weigh-in reported as a logged food), and it can never meet the push reminders' own
  // claims (push:…) in the same table.
  const key = `${req.method} ${new URL(req.url).pathname} ${raw}`
  // answers stored before keys were scoped (a retry queued across the upgrade): still replayed; the
  // push reminders' and assistants' (MCP) own keys never count as such
  const [legacy] = await db.select().from(idempotencyKeys).where(and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, raw))).limit(1)
  if (legacy && legacy.status > 0 && legacy.response !== null && !raw.startsWith('push:') && !raw.startsWith('mcp:')) return replay(legacy.status, legacy.response)

  let first: Response | undefined
  const r = await runOnce(db, userId, key, async () => {
    first = await run()
    return { status: first.status, body: first.ok ? await first.clone().json().catch(() => null) : null }
  })
  return r.replayed || !first ? replay(r.status, r.body) : first
}

/**
 * The same rules without HTTP: `key` is the caller's full key (already scoped to its operation),
 * `run` answers with a status and a JSON body. Only 2xx answers are kept and replayed
 * (`replayed: true`); a failed or refused attempt frees the key. A second call while the first
 * still runs throws 409 `in_progress`.
 *
 * `atomic`: `run` gets a transaction, and the answer is stored in that same transaction, so the
 * change and its stored answer are saved together or not at all (a retry never repeats a change
 * whose answer was lost). The reservation itself is committed before, so a second call still gets
 * `in_progress` at once instead of waiting. The transaction holds the reservation (locked, after
 * the person's row) while `run` runs: a retry that finds it old enough to take over waits for it
 * and then replays the answer, and a reservation that is no longer there (taken over or freed
 * before the transaction began, or gone when the change is done) runs nothing and saves nothing
 * (`in_progress`). Without it, `run` writes on `db` as it always did.
 */
export async function runOnce<T>(
  db: Db,
  userId: string,
  key: string,
  run: (db: Db) => Promise<{ status: number; body: T }>,
  opts: { atomic?: boolean } = {},
): Promise<{ status: number; body: T; replayed: boolean }> {
  const where = and(eq(idempotencyKeys.userId, userId), eq(idempotencyKeys.key, key))
  const inProgress = () => new HttpError(409, 'in_progress', 'This change is being saved right now')
  // Own the key before running: a new reservation, or one left behind by a crash, taken over by
  // exactly one caller. A reservation that vanished in between (its request failed) is tried again.
  for (let tries = 0; ; tries++) {
    const [reserved] = await db.insert(idempotencyKeys).values({ userId, key, status: 0, response: null }).onConflictDoNothing().returning()
    if (reserved) break
    const [hit] = await db.select().from(idempotencyKeys).where(where).limit(1)
    if (hit && hit.status > 0) return { status: hit.status, body: hit.response as T, replayed: true }
    if (hit && Date.now() - hit.createdAt.getTime() < STALE_MS) throw inProgress()
    if (hit) {
      // only the caller whose update still finds it stale owns it
      const [claimed] = await db
        .update(idempotencyKeys)
        .set({ createdAt: new Date() })
        .where(and(where, eq(idempotencyKeys.status, 0), lt(idempotencyKeys.createdAt, new Date(Date.now() - STALE_MS))))
        .returning({ key: idempotencyKeys.key })
      if (claimed) break
    }
    if (tries >= 2) throw inProgress()
  }

  const ok = (status: number) => status >= 200 && status < 300
  let res: { status: number; body: T }
  try {
    res = opts.atomic
      ? await db.transaction(async (tx) => {
          const pending = and(where, eq(idempotencyKeys.status, 0))
          await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update')
          const [held] = await tx.select({ key: idempotencyKeys.key }).from(idempotencyKeys).where(pending).for('update')
          if (!held) throw inProgress()
          const r = await run(tx as unknown as Db)
          if (ok(r.status)) {
            const [stored] = await tx.update(idempotencyKeys).set({ status: r.status, response: r.body ?? null }).where(pending).returning({ key: idempotencyKeys.key })
            if (!stored) throw inProgress()
          }
          return r
        })
      : await run(db)
  } catch (e) {
    // frees the reservation only: an answer stored before the error (atomic mode, the commit went
    // through and the reply was lost on the way) must stay, so a retry replays it
    await db.delete(idempotencyKeys).where(and(where, eq(idempotencyKeys.status, 0)))
    throw e
  }
  if (ok(res.status)) {
    if (!opts.atomic) await db.update(idempotencyKeys).set({ status: res.status, response: res.body ?? null }).where(where)
    if (Math.random() < 0.02) await db.delete(idempotencyKeys).where(lt(idempotencyKeys.createdAt, new Date(Date.now() - KEEP_MS))).catch(() => {})
  } else {
    // only successes are remembered: a refused attempt may be retried and succeed
    await db.delete(idempotencyKeys).where(where)
  }
  return { ...res, replayed: false }
}

function replay(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'idempotent-replay': 'true' } })
}
