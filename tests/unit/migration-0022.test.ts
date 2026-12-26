// 0022 adds Cyrillic to search_text (#161). Before it, searchKey() dropped every Cyrillic
// character, so a Russian or Ukrainian name kept only its Latin brand alias (or nothing at all),
// and no Cyrillic search could match the food. The migration rebuilds the key for every such row
// and keeps an old Latin alias.
import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const sql = readFileSync(new URL('../../drizzle/0022_search_text_cyrillic.sql', import.meta.url), 'utf8')
const statements = sql.split('--> statement-breakpoint').map((s) => s.trim()).filter(Boolean)
const FOOD_IDS = ['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8']

let db: PGlite
beforeAll(async () => {
  db = new PGlite()
  await db.waitReady
  await db.exec(`
    CREATE TABLE "foods" ("id" text PRIMARY KEY, "name" text NOT NULL, "brand" text, "names" jsonb NOT NULL DEFAULT '{}'::jsonb, "search_text" text NOT NULL DEFAULT '');
    CREATE TABLE "supplements" ("id" text PRIMARY KEY, "name" text NOT NULL, "brand" text, "search_text" text NOT NULL DEFAULT '');
  `)
  const foods: [string, string, string | null, object, string][] = [
    ['f1', 'Творог 5 %', null, {}, ''],
    ['f2', 'Кетчуп томатный', 'Heinz', {}, ''],
    ['f3', 'Курица', null, {}, 'chicken'],
    ['f4', '鸡胸肉', null, {}, '鸡胸肉'],
    ['f5', 'Мёд', null, {}, ''],
    ['f6', 'Свёкла', null, {}, ''],
    ['f7', 'Chicken', null, { ru: 'Курица' }, 'chicken'],
    ['f8', 'Курица', 'Петушок', {}, 'petushok'],
  ]
  for (const [id, name, brand, names, key] of foods) {
    await db.query('INSERT INTO "foods" ("id","name","brand","names","search_text") VALUES ($1,$2,$3,$4::jsonb,$5)', [id, name, brand, JSON.stringify(names), key])
  }
  const supplements: [string, string, string | null, string][] = [
    ['s1', 'Рыбий жир', null, ''],
    ['s2', 'Витамин D', null, ''],
    ['s3', 'Йогурт', null, ''],
    ['s4', 'Fish oil', null, 'fish oil'],
  ]
  for (const [id, name, brand, key] of supplements) {
    await db.query('INSERT INTO "supplements" ("id","name","brand","search_text") VALUES ($1,$2,$3,$4)', [id, name, brand, key])
  }
})
afterAll(async () => {
  await db.close()
})

async function migrate() {
  for (const statement of statements) await db.exec(statement)
}

async function key(table: 'foods' | 'supplements', id: string): Promise<string> {
  const r = await db.query(`SELECT "search_text" FROM "${table}" WHERE "id" = $1`, [id])
  return (r.rows[0] as { search_text: string }).search_text
}

describe('migration 0022', () => {
  it('rebuilds Cyrillic keys, folds ё and й, and keeps Latin aliases and Han keys', async () => {
    await migrate()
    expect(await key('foods', 'f1')).toBe('творог 5 %')
    expect(await key('foods', 'f2')).toBe('кетчуп томатныи heinz')
    // The old key only had the Latin word; the new Cyrillic key joins it rather than replacing it.
    expect(await key('foods', 'f3')).toBe('курица chicken')
    expect(await key('foods', 'f4')).toBe('鸡胸肉')
    expect(await key('foods', 'f5')).toBe('мед')
    expect(await key('foods', 'f6')).toBe('свекла')
    // A Russian name from names.ru joins the English name and the old alias is not repeated.
    expect(await key('foods', 'f7')).toBe('chicken курица')
    expect(await key('foods', 'f8')).toBe('курица петушок petushok')
    expect(await key('supplements', 's1')).toBe('рыбии жир')
    expect(await key('supplements', 's2')).toBe('витамин d')
    expect(await key('supplements', 's3')).toBe('иогурт')
    expect(await key('supplements', 's4')).toBe('fish oil')
  })

  it('is idempotent', async () => {
    const before = await Promise.all(FOOD_IDS.map((id) => key('foods', id)))
    await migrate()
    const after = await Promise.all(FOOD_IDS.map((id) => key('foods', id)))
    expect(after).toEqual(before)
    expect(await key('supplements', 's1')).toBe('рыбии жир')
  })
})
