// CSV food tables seen from the database side: what tables are in the catalogue, a dry-run of an
// import, the import itself (through upsertFoods, so re-importing updates the same foods), and
// deleting one table. Shared by the admin API (the Food data page) and the checks around it.
import { and, eq, like, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { foods, importRuns } from '@/db/schema'
import { HttpError } from '@/server/http'
import { stripNul, upsertFoodsIn } from '../foods/service'
import { parseCsvText, CSV_TABLE_ID, type CsvDataset } from './csv'
import type { NormalizedFood } from './types'

export interface CsvTable extends CsvDataset {
  count: number
}

export interface CsvImportPreview {
  id: string
  name: string
  /** data rows in the file (kept + skipped) */
  rows: number
  /** foods that will be written (unique source ids) */
  foods: number
  skipped: number
  added: number
  updated: number
  columns: string[]
  sample: string[]
}

export interface CsvImportResult {
  id: string
  name: string
  rows: number
  imported: number
  skipped: number
  updated: number
}

const rowsOf = <T>(res: unknown): T[] => (Array.isArray(res) ? (res as T[]) : ((res as { rows?: T[] } | null)?.rows ?? []))

interface TableRow {
  id: string
  count: number | string
  attribution: string | null
  license: string | null
  url: string | null
  per: string | null
  language: string | null
}

/** Every imported CSV table, derived from the rows it wrote (`source_id` is `<table id>:<food id>`). */
export async function listCsvTables(db: Db): Promise<CsvTable[]> {
  const res = await db.execute(sql`
    select split_part(source_id, ':', 1) as id,
      count(*)::int as count,
      (array_agg(attribution order by updated_at desc))[1] as attribution,
      (array_agg(license order by updated_at desc))[1] as license,
      (array_agg(source_url order by updated_at desc))[1] as url,
      (array_agg(basis_unit order by updated_at desc))[1] as per,
      (array_agg(language order by updated_at desc))[1] as language
    from foods
    where source = 'csv'
    group by split_part(source_id, ':', 1)
    order by 1`)
  return rowsOf<TableRow>(res)
    .filter((r) => CSV_TABLE_ID.test(r.id))
    .map((r) => {
      const attribution = r.attribution ?? ''
      const per = r.per === 'ml' || r.per === 'serving' ? r.per : 'g'
      return {
        id: r.id,
        name: attribution.split(': ')[0] || r.id,
        license: r.license ?? '',
        attribution,
        url: r.url,
        per,
        language: r.language,
        count: Number(r.count) || 0,
      }
    })
}

async function existingSourceIds(db: Db, tableId: string): Promise<Set<string>> {
  const rows = await db
    .select({ sourceId: foods.sourceId })
    .from(foods)
    .where(and(eq(foods.source, 'csv'), like(foods.sourceId, `${tableId}:%`)))
  return new Set(rows.map((r) => r.sourceId))
}

/** Unique rows by source id, with NUL stripped exactly as the food store writes the id. */
function bySourceId(foods: NormalizedFood[]): Map<string, NormalizedFood> {
  const out = new Map<string, NormalizedFood>()
  for (const f of foods) {
    const sourceId = stripNul(f.sourceId)
    out.set(sourceId, sourceId === f.sourceId ? f : { ...f, sourceId })
  }
  return out
}

/** What importing this text would do: counts only, nothing written. */
export async function previewCsvImport(db: Db, ds: CsvDataset, text: string): Promise<CsvImportPreview> {
  const parsed = parseCsvText(text, ds)
  const unique = bySourceId(parsed.foods)
  if (!unique.size) throw new HttpError(400, 'csv_no_rows', 'No rows with a food name and nutrients were found')
  const existing = await existingSourceIds(db, ds.id)
  const updated = [...unique.keys()].filter((id) => existing.has(id)).length
  return {
    id: ds.id,
    name: ds.name,
    rows: parsed.foods.length + parsed.skipped,
    foods: unique.size,
    skipped: parsed.skipped,
    added: unique.size - updated,
    updated,
    columns: parsed.columns,
    sample: [...unique.values()].slice(0, 5).map((f) => f.name),
  }
}

/** Import (or update) one CSV table, recorded as an import run like the command-line importer.
 *  The whole table commits in one transaction: a failure leaves neither rows nor a run behind. */
export async function importCsvTable(db: Db, ds: CsvDataset, text: string, sourceName = 'upload.csv'): Promise<CsvImportResult> {
  const parsed = parseCsvText(text, ds)
  const unique = [...bySourceId(parsed.foods).values()]
  if (!unique.length) throw new HttpError(400, 'csv_no_rows', 'No rows with a food name and nutrients were found')
  const totalRows = parsed.foods.length + parsed.skipped
  return db.transaction(async (tx) => {
    const t = tx as unknown as Db
    const existing = await existingSourceIds(t, ds.id)
    const updated = unique.filter((f) => existing.has(f.sourceId)).length
    const [run] = await t
      .insert(importRuns)
      .values({ source: 'csv', sourceVersion: ds.id, fileName: sourceName, status: 'running' })
      .returning({ id: importRuns.id })
    let written = 0
    for (let i = 0; i < unique.length; i += 500) written += (await upsertFoodsIn(t, unique.slice(i, i + 500), run.id)).length
    await t
      .update(importRuns)
      .set({ status: 'done', stats: { read: totalRows, written, skipped: parsed.skipped }, finishedAt: new Date() })
      .where(eq(importRuns.id, run.id))
    return { id: ds.id, name: ds.name, rows: totalRows, imported: written, skipped: parsed.skipped, updated }
  })
}

/** Remove every food of one CSV table. Diary entries keep their snapshots. */
export async function deleteCsvTable(db: Db, tableId: string): Promise<number> {
  if (!CSV_TABLE_ID.test(tableId)) throw new HttpError(400, 'invalid_table_id', 'The table id must be up to 24 lower-case letters, digits or dashes')
  const where = and(eq(foods.source, 'csv'), like(foods.sourceId, `${tableId}:%`))
  const [{ n }] = await db.select({ n: sql<number>`count(*)::int` }).from(foods).where(where)
  await db.delete(foods).where(where)
  return n
}
