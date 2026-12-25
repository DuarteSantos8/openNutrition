// The foods offered on a newcomer's first "Add food" have to be there, also on a fresh server that only
// knows the small bundled catalogue: in every language, and as the plain food, not a cake or a flour.
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readdirSync } from 'node:fs'
import { freshDb, signUp } from '../helpers'
import { streamJsonArray } from '../../scripts/import/lib'
import { normalizeFdcFood } from '@/modules/sources/usda'
import { searchFoods, searchSchema, upsertFoods } from '@/modules/foods/service'
import type { NormalizedFood } from '@/modules/sources/types'
import { translator } from '@/i18n/all'
import type { Locale } from '@/i18n/locales'

const ALL: Locale[] = ['en', 'de', 'fr', 'it', 'es', 'pt', 'vi', 'zh-Hans', 'zh-Hant']
const PLAIN = [/^Bananas, ripe/, /^Eggs, .*egg whole/, /^Oats, .*rolled/, /^Milk, whole/, /^Yogurt, plain, whole milk/, /^Apples, .*raw/, /^Rice, white, .*raw/, /^Chicken, breast, boneless, skinless, raw/, /^Oranges, raw/]
let h: Awaited<ReturnType<typeof freshDb>>
let id: string

beforeAll(async () => {
  h = await freshDb()
  id = (await signUp('starters')).id
  const list: NormalizedFood[] = []
  const file = readdirSync('seed').find((f) => f.startsWith('usda-foundation-'))!
  for await (const f of streamJsonArray(`seed/${file}`)) {
    const n = normalizeFdcFood(f as never)
    if (n) list.push(n)
  }
  for (let i = 0; i < list.length; i += 100) await upsertFoods(h.db, list.slice(i, i + 100))
}, 60_000)
afterAll(() => h.close())

it.each(ALL)('every food to start with is found (%s)', async (locale) => {
  const words = translator(locale)('add.starters').split(', ')
  expect(words.length).toBeGreaterThan(5)
  const seen = new Set<number>()
  for (const w of words) {
    const top = (await searchFoods(h.db, id, searchSchema.parse({ q: w }), locale)).items[0]?.name ?? '(nothing)'
    const which = PLAIN.findIndex((r) => r.test(top))
    expect(which, `${w} -> ${top}`).toBeGreaterThanOrEqual(0)
    seen.add(which)
  }
  // no two words for the same food
  expect(seen.size).toBe(words.length)
})
