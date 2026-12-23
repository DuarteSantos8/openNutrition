import { readFileSync } from 'node:fs'
import { PGlite } from '@electric-sql/pglite'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { searchKey } from '@/modules/foods/text'

// Names with a ligature had it dropped from their search key ("œuf" -> "uf"); 0023 writes the key again.
const statements = readFileSync(new URL('../../drizzle/0023_search_text_ligatures.sql', import.meta.url), 'utf8').split('--> statement-breakpoint')
let db: PGlite
const migrate = async () => { for (const s of statements) await db.exec(s) }
const keys = async (t: string) => Object.fromEntries((await db.query<{ id: string; search_text: string }>(`select id, search_text from ${t}`)).rows.map((r) => [r.id, r.search_text]))

beforeAll(async () => {
  db = new PGlite()
  await db.exec(`
    CREATE TABLE "foods" ("id" text PRIMARY KEY, "name" text NOT NULL, "brand" text, "names" jsonb NOT NULL DEFAULT '{}'::jsonb, "search_text" text NOT NULL DEFAULT '');
    CREATE TABLE "supplements" ("id" text PRIMARY KEY, "name" text NOT NULL, "brand" text, "search_text" text NOT NULL DEFAULT '');
    INSERT INTO "foods" VALUES ('f1', 'Bœuf haché', 'Œuvre', '{}', 'b uf hache uvre'), ('f2', 'Egg', null, '{"fr":"Œuf"}', 'egg uf hen'), ('f3', 'Rømme', null, '{}', 'untouched'), ('f4', 'Dansk Æg', null, '{}', 'dansk g');
    INSERT INTO "supplements" VALUES ('s1', 'Cœur', null, 'c ur'), ('s2', 'Zinc', null, 'old');
  `)
})
afterAll(async () => db.close())

it('writes the ligatures out, keeps the synonyms, and leaves every other row alone', async () => {
  expect(searchKey('Bœuf haché', 'Œuvre')).toBe('boeuf hache oeuvre')
  await migrate()
  const f = await keys('foods')
  expect(f.f1.startsWith(searchKey('Bœuf haché', 'Œuvre'))).toBe(true)
  expect(f.f2).toContain('oeuf')
  expect(f.f2).toContain('hen')
  expect(f.f3).toBe('untouched')
  expect(f.f4.startsWith('dansk aeg')).toBe(true)
  const s = await keys('supplements')
  expect(s.s1.startsWith('coeur')).toBe(true)
  expect(s.s2).toBe('old')
  await migrate()
  expect(await keys('foods')).toEqual(f)
  expect(await keys('supplements')).toEqual(s)
})
