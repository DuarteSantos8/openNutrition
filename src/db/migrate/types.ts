// The SQL Liquibase generated ahead of time (db/generated/<dbms>.json, see scripts/db/gen-sql.mjs).
// Liquibase itself needs Java; the app, the tests and the phone only need this file and runner.ts.

export type Dbms = 'postgresql' | 'mariadb'

export interface GeneratedChangeSet {
  /** Liquibase's identity of a changeset: id, author and the changelog file it lives in. */
  id: string
  author: string
  filename: string
  /** Checksum as Liquibase writes it ("9:…"), so a later `liquibase update` sees nothing changed. */
  md5sum: string
  description: string
  comments: string
  /** Part of the schema drizzle migrations 0000–0017 already made: marked as run on such a database. */
  baseline: boolean
  /** The statements, in order, without trailing semicolons. */
  statements: string[]
}

export interface GeneratedChangelog {
  dbms: Dbms
  liquibase: string
  /** Name of the ledger table as Liquibase spells it on this database. */
  table: string
  /** DDL that creates the ledger table, exactly as Liquibase would. */
  createTable: string[]
  changeSets: GeneratedChangeSet[]
}

/** The little a migration needs from a connection, whatever the driver. */
export interface MigrationSession {
  dbms: Dbms
  exec(sql: string): Promise<void>
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>
}

export interface MigrationClient {
  dbms: Dbms
  /** Runs fn on one connection for its whole length (locks and transactions depend on that). */
  session<T>(fn: (s: MigrationSession) => Promise<T>): Promise<T>
}
