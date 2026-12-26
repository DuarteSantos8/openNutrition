import { readFileSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { createDb, setDbForTests, type Db } from '@/db'

/** Run one migration file again, as an upgrade would: for tests of migrations that repair existing rows. */
export async function runMigration(db: Db, file: string) {
  const text = readFileSync(new URL(`../drizzle/${file}`, import.meta.url), 'utf8')
  for (const stmt of text.split('--> statement-breakpoint')) if (stmt.trim()) await db.execute(sql.raw(stmt))
}

let dbs = 0
/** A new, empty database on the PostgreSQL server at TEST_PG_URL (postgres://user@host:port). */
async function serverDb(server: string): Promise<string> {
  const postgres = (await import('postgres')).default
  const admin = postgres(`${server}/postgres`, { max: 1 })
  const name = `on_test_${process.pid}_${Date.now()}_${++dbs}`
  await admin.unsafe(`create database ${name}`)
  await admin.end()
  return `${server}/${name}`
}

/**
 * Fresh database with all migrations applied, installed as the process db: PGlite in memory, or with TEST_PG_URL set a
 * real PostgreSQL, as on a server.
 */
export async function freshDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const server = process.env.TEST_PG_URL
  const h = await createDb(server ? await serverDb(server) : 'pglite:memory', { migrate: true })
  setDbForTests(h)
  return {
    db: h.db,
    close: async () => {
      setDbForTests(undefined)
      await h.close()
    },
  }
}

type AnyHandler = (req: Request, ctx: never) => Promise<Response>

export interface CallOpts {
  body?: unknown
  cookie?: string
  headers?: Record<string, string>
  params?: Record<string, string>
}

/** Invoke a Next route handler directly. */
export async function call(handler: AnyHandler, method: string, path: string, opts: CallOpts = {}) {
  const headers = new Headers(opts.headers)
  if (opts.cookie) headers.set('cookie', opts.cookie)
  let body: BodyInit | undefined
  if (opts.body instanceof FormData) body = opts.body
  else if (opts.body !== undefined) {
    body = JSON.stringify(opts.body)
    headers.set('content-type', 'application/json')
  }
  const req = new Request(`http://localhost${path}`, { method, headers, body })
  const res = await handler(req, { params: Promise.resolve(opts.params ?? {}) } as never)
  const text = await res.text()
  let json: any = null // eslint-disable-line @typescript-eslint/no-explicit-any
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = text
  }
  return { status: res.status, json, headers: res.headers }
}

export function cookieFrom(res: { headers: Headers }): string {
  const sc = res.headers.get('set-cookie') ?? ''
  return sc.split(';')[0]
}

let n = 0
/** Register a fresh user through the real route and return its cookie. */
export async function signUp(name = 'user'): Promise<{ cookie: string; id: string; email: string }> {
  const { POST } = await import('@/app/api/v1/auth/register/route')
  const email = `${name}${++n}-${Date.now()}@example.test`
  const r = await call(POST, 'POST', '/api/v1/auth/register', { body: { email, password: 'correct horse battery', displayName: name } })
  if (r.status !== 201) throw new Error('signUp failed: ' + JSON.stringify(r.json))
  return { cookie: cookieFrom(r), id: r.json.user.id, email }
}
