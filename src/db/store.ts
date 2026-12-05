// The database as the rest of the app sees it: the Drizzle handle, the dialect that knows how
// this database writes what differs, the tables (of the matching dialect) and the repositories.
//
// Services are handed the Drizzle handle (`db`) as before; store(db) finds the Store that belongs
// to it, also for a transaction's handle. Repositories never import tables themselves: they get
// `t` from here, so the same repository runs on PostgreSQL and on MariaDB.
import { entityKind } from 'drizzle-orm'
import type { Db } from './index'
import * as pgTables from './schema'
import { postgresDialect } from './dialect/postgres'
import type { Dialect } from './dialect/types'
import { makeRepos, type Repos } from '../repos'

/** The tables, typed as the PostgreSQL model (the MariaDB twin has the same names and row types). */
export type Tables = typeof pgTables

export interface Store {
  db: Db
  dialect: Dialect
  t: Tables
  repos: Repos
  /** Runs fn in a transaction; the Store it gets writes inside that transaction. */
  tx<T>(fn: (s: Store) => Promise<T>): Promise<T>
}

const stores = new WeakMap<object, Store>()
let mysqlParts: { dialect: Dialect; t: Tables } | null = null

/** Called by the MariaDB driver setup, so store() can serve its handles (and keeps mysql code out of other bundles). */
export function registerMysql(parts: { dialect: Dialect; t: Tables }) {
  mysqlParts = parts
}

export function makeStore(db: Db, dialect: Dialect, t: Tables): Store {
  let made: Repos | undefined
  const s: Store = {
    db,
    dialect,
    t,
    get repos() {
      return (made ??= makeRepos({ db, dialect, t, tx: s.tx }))
    },
    tx: (fn) => (db as unknown as { transaction: <T>(f: (tx: unknown) => Promise<T>) => Promise<T> }).transaction((tx) => fn(makeStore(tx as Db, dialect, t))),
  }
  stores.set(db as object, s)
  return s
}

function kindOf(db: Db): string {
  const d = (db as unknown as { dialect?: { constructor?: Record<symbol, string> } }).dialect
  return d?.constructor?.[entityKind] ?? ''
}

/** The Store of a Drizzle handle (the process database, a test database, or a transaction). */
export function store(db: Db): Store {
  const known = stores.get(db as object)
  if (known) return known
  if (kindOf(db) === 'MySqlDialect') {
    if (!mysqlParts) throw new Error('a MariaDB handle, but the MariaDB dialect was never loaded')
    return makeStore(db, mysqlParts.dialect, mysqlParts.t)
  }
  return makeStore(db, postgresDialect, pgTables)
}

/** Shorthand: the repositories of a Drizzle handle. */
export const repos = (db: Db): Repos => store(db).repos
