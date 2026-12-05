// The tables for MariaDB, made from the PostgreSQL model (schema.ts) instead of being written twice.
//
// The database itself comes from Liquibase (db/changelog), so these objects only have to read and
// write rows the way schema.ts does: same table and column names, same row types in TypeScript.
//   uuid        -> CHAR(36); new ids are made in JavaScript (the dialect needs them to read a row back)
//   jsonb       -> JSON, which MariaDB hands back as text: parsed here
//   timestamptz -> DATETIME(3) in UTC (the pool runs with timezone 'Z' and dateStrings)
//   date        -> DATE as 'YYYY-MM-DD'
//   real        -> DOUBLE
// Indexes, foreign keys and defaults stay with Liquibase.
import { randomUUID } from 'node:crypto'
import { is, type Column } from 'drizzle-orm'
import { boolean, customType, date, datetime, double, int, mysqlTable, primaryKey, text, varchar, type MySqlColumnBuilderBase } from 'drizzle-orm/mysql-core'
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core'
import * as pg from './schema'

const json = customType<{ data: unknown; driverData: string }>({
  dataType: () => 'json',
  toDriver: (v) => JSON.stringify(v),
  fromDriver: (v) => (typeof v === 'string' ? JSON.parse(v) : v),
})

type Col = Column & { primary: boolean; defaultFn?: () => unknown; onUpdateFn?: () => unknown; config?: { withTimezone?: boolean } }

function column(c: Col): MySqlColumnBuilderBase {
  let b: MySqlColumnBuilderBase & { $defaultFn: (fn: () => unknown) => MySqlColumnBuilderBase; $onUpdateFn: (fn: () => unknown) => MySqlColumnBuilderBase; primaryKey: () => MySqlColumnBuilderBase; autoincrement: () => MySqlColumnBuilderBase; notNull: () => MySqlColumnBuilderBase }
  switch (c.columnType) {
    case 'PgUUID':
      b = varchar(c.name, { length: 36 }) as never
      // defaultRandom(): the id is made here, so a written row can be found again
      if (c.hasDefault && !c.defaultFn) b = b.$defaultFn(() => randomUUID()) as never
      break
    case 'PgText':
      b = (c.primary ? varchar(c.name, { length: 255 }) : text(c.name)) as never
      break
    case 'PgJsonb':
    case 'PgJson':
      b = json(c.name) as never
      break
    case 'PgTimestamp':
      b = datetime(c.name, { mode: 'date', fsp: 3 }) as never
      break
    case 'PgDateString':
    case 'PgDate':
      b = date(c.name, { mode: 'string' }) as never
      break
    case 'PgReal':
    case 'PgDoublePrecision':
      b = double(c.name) as never
      break
    case 'PgInteger':
      b = int(c.name) as never
      break
    case 'PgSerial':
      b = int(c.name).autoincrement() as never
      break
    case 'PgBoolean':
      b = boolean(c.name) as never
      break
    default:
      throw new Error(`schema.mysql: no MariaDB column for ${c.columnType} (${c.name})`)
  }
  if (c.notNull) b = b.notNull() as never
  if (c.defaultFn) b = b.$defaultFn(c.defaultFn) as never
  if (c.onUpdateFn) b = b.$onUpdateFn(c.onUpdateFn) as never
  if (c.primary) b = b.primaryKey() as never
  return b
}

function twin(table: PgTable) {
  const cfg = getTableConfig(table)
  // property name of each column, by the column's SQL name
  const keyOf = new Map<string, string>()
  for (const [k, c] of Object.entries(table as unknown as Record<string, unknown>)) if (cfg.columns.includes(c as never)) keyOf.set((c as Column).name, k)
  const cols: Record<string, MySqlColumnBuilderBase> = {}
  for (const c of cfg.columns) cols[keyOf.get(c.name)!] = column(c as unknown as Col)
  const composite = cfg.primaryKeys[0]
  return mysqlTable(cfg.name, cols, (t) => (composite ? [primaryKey({ name: composite.getName(), columns: composite.columns.map((c) => t[keyOf.get(c.name)!] as never) as never })] : []))
}

function build(): typeof pg {
  const out: Record<string, unknown> = {}
  for (const [name, v] of Object.entries(pg)) out[name] = is(v, PgTable) ? twin(v) : v
  // the same names and row types as the PostgreSQL model: repositories are written against those
  return out as unknown as typeof pg
}

export const mysqlTables = build()
