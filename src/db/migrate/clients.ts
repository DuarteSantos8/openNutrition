// MigrationClient for each driver: what runner.ts needs, on one connection.
import type { PGlite } from '@electric-sql/pglite'
import type { Sql } from 'postgres'
import type { GeneratedChangelog, MigrationClient } from './types'

export function pgliteClient(client: Pick<PGlite, 'exec' | 'query'>): MigrationClient {
  return {
    dbms: 'postgresql',
    session: (fn) =>
      fn({
        dbms: 'postgresql',
        exec: async (sql) => void (await client.exec(sql)),
        query: async <T>(sql: string, params?: unknown[]) => (await client.query<T>(sql, params as never)).rows,
      }),
  }
}

export function postgresJsClient(sql: Sql): MigrationClient {
  return {
    dbms: 'postgresql',
    async session(fn) {
      // one connection for the lock, the transactions and the ledger
      const conn = await sql.reserve()
      try {
        return await fn({
          dbms: 'postgresql',
          exec: async (q) => void (await conn.unsafe(q)),
          query: async <T>(q: string, params?: unknown[]) => (await conn.unsafe(q, params as never)) as unknown as T[],
        })
      } finally {
        conn.release()
      }
    },
  }
}

/** db/generated/<dbms>.json, read from the working directory (the server and the scripts). */
export async function loadChangelog(dbms: GeneratedChangelog['dbms']): Promise<GeneratedChangelog> {
  const { readFile } = await import('node:fs/promises')
  const path = await import('node:path')
  const file = path.join(process.cwd(), 'db', 'generated', `${dbms}.json`)
  return JSON.parse(await readFile(file, 'utf8')) as GeneratedChangelog
}
