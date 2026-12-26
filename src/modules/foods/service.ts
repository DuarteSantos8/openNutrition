// The local food catalogue: storage, search, barcode lookup, duplicates and contributions.

import { and, desc, eq, inArray, isNull, notLike, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { diaryEntries, foodBarcodes, foods, recentSearches } from '@/db/schema'
import { allBarcodeKeys, normalizeBarcode, type BarcodeFormat } from '@/lib/barcode'
import { GROUP_ORDER, groupOf, groupParts } from '@/lib/foodGroups'
import { cleanNutrients, completeness, type NutrientCode } from '@/lib/nutrients/registry'
import { energyLooksInconsistent, type Serving } from '@/lib/nutrients/calc'
import { HttpError, notFound } from '@/server/http'
import type { User } from '@/server/session'
import { LICENSES } from '../sources/licenses'
import { config } from '@/server/config'
import { barcodeProviders, searchProvider } from '../sources/registry'
import { ProviderError, type NormalizedFood } from '../sources/types'
import { bestFor, englishFor, isCompound, englishNames, respell, vietnameseTokens } from './terms'
import { dedupeKey, searchKey, outsideSearchKey } from './text'

export type Food = typeof foods.$inferSelect

// ------------------------------------------------------------------ storage --

// USDA leaves carbohydrate out of plain meat and fish because there is none to measure. Shown as
// "?" that only adds noise, so it is stored as a derived 0. Breaded or marinated items in these
// categories list their carbs, so they are untouched. Migration 0008 did the same for old rows.
const ZERO_CARB_CATEGORY = /^(Poultry|Beef|Pork|Lamb, Veal, and Game|Finfish and Shellfish) Products$/

export function fillKnownZeros(f: NormalizedFood): Pick<NormalizedFood, 'nutrients' | 'nutrientFlags'> {
  const n = f.nutrients
  if (f.source !== 'usda' || !f.category || !ZERO_CARB_CATEGORY.test(f.category) || n.carbohydrate !== undefined || n.protein === undefined) return f
  return { nutrients: { ...n, carbohydrate: 0 }, nutrientFlags: { ...f.nutrientFlags, carbohydrate: 'derived' } }
}

/**
 * PostgreSQL takes no NUL character, in text or in jsonb: two products in the Open Food Facts dump
 * carry one in a text field, and the whole import stopped there (#83). They mean nothing, so they go.
 */
export function stripNul<T>(v: T): T {
  if (typeof v === 'string') return (v.includes('\u0000') ? v.replaceAll('\u0000', '') : v) as T
  if (Array.isArray(v)) return v.map(stripNul) as T
  if (v && typeof v === 'object' && !(v instanceof Date)) return Object.fromEntries(Object.entries(v).map(([k, x]) => [stripNul(k), stripNul(x)])) as T
  return v
}

function toRow(input: NormalizedFood, importRunId: number | null) {
  const raw = stripNul(input)
  const f = { ...raw, ...fillKnownZeros(raw) }
  return {
    source: f.source,
    sourceId: f.sourceId,
    name: f.name,
    brand: f.brand,
    category: f.category,
    barcode: f.barcode,
    basisUnit: f.basisUnit,
    nutrients: f.nutrients,
    nutrientFlags: f.nutrientFlags,
    density: f.density,
    servings: f.servings,
    defaultServingId: f.defaultServingId,
    packageQuantity: f.packageQuantity,
    packageUnit: f.packageUnit,
    ingredientsText: f.ingredientsText,
    imageUrl: f.imageUrl,
    imageLicense: f.imageLicense,
    license: f.license,
    attribution: f.attribution,
    sourceUrl: f.sourceUrl,
    language: f.language,
    completeness: completeness(f.nutrients),
    qualityFlags: f.qualityFlags,
    scores: f.scores ?? {},
    names: f.names ?? {},
    // every language's name finds the food: "lait" finds the carton labelled "Milch"
    searchText: searchKey(f.name, f.brand, ...(f.synonyms ?? []), ...new Set(Object.values(f.names ?? {}).filter((n) => n && n !== f.name))).slice(0, 2000),
    importRunId,
    importedAt: new Date(),
    sourceUpdatedAt: f.sourceUpdatedAt,
    updatedAt: new Date(),
  }
}

/**
 * Insert or update records by (source, source_id). Safe to rerun: an unchanged record is
 * rewritten with the same values, a changed one is updated, nothing is duplicated.
 * Diary entries keep their own snapshots, so updates never alter history.
 */
export async function upsertFoods(db: Db, list: NormalizedFood[], importRunId: number | null = null): Promise<{ id: string; sourceId: string }[]> {
  if (list.length === 0) return []
  // de-duplicate within the batch: ON CONFLICT cannot touch the same row twice
  const byKey = new Map<string, NormalizedFood>()
  for (const f of list) byKey.set(`${f.source}:${f.sourceId}`, f)
  const rows = [...byKey.values()].map((f) => toRow(f, importRunId))
  const excluded = (col: string) => sql.raw(`excluded."${col}"`)
  // a record that comes back without energy never replaces one that has it, with everything that
  // belongs to those numbers (#89: a bulk import wiped a milk's macros a barcode lookup had stored)
  const lostEnergy = sql`(${foods.nutrients} ? 'energy' and not (excluded.nutrients ? 'energy'))`
  const nutrition = (col: string, current: unknown) => sql`case when ${lostEnergy} then ${current} else ${excluded(col)} end`
  const out = await db
    .insert(foods)
    .values(rows)
    .onConflictDoUpdate({
      target: [foods.source, foods.sourceId],
      set: {
        name: excluded('name'),
        brand: excluded('brand'),
        category: excluded('category'),
        barcode: excluded('barcode'),
        basisUnit: nutrition('basis_unit', foods.basisUnit),
        nutrients: nutrition('nutrients', foods.nutrients),
        nutrientFlags: nutrition('nutrient_flags', foods.nutrientFlags),
        density: excluded('density'),
        servings: excluded('servings'),
        defaultServingId: excluded('default_serving_id'),
        packageQuantity: excluded('package_quantity'),
        packageUnit: excluded('package_unit'),
        ingredientsText: excluded('ingredients_text'),
        imageUrl: excluded('image_url'),
        imageLicense: excluded('image_license'),
        scores: excluded('scores'),
        // names merge: a re-import adds languages, never drops the ones another import gave it
        names: sql`${foods.names} || excluded.names`,
        license: excluded('license'),
        attribution: excluded('attribution'),
        sourceUrl: excluded('source_url'),
        language: excluded('language'),
        completeness: nutrition('completeness', foods.completeness),
        qualityFlags: nutrition('quality_flags', foods.qualityFlags),
        // words added later (French/Italian/English names of Swiss foods) survive a re-import of the
        // Swiss record (other sources always take the new text);
        // same record; a renamed record starts over and the names import adds them back
        searchText: sql`case when ${foods.source} = 'swiss' and left(${foods.searchText}, length(excluded.search_text) + 1) = excluded.search_text || ' ' then ${foods.searchText} else excluded.search_text end`,
        importRunId: excluded('import_run_id'),
        importedAt: excluded('imported_at'),
        sourceUpdatedAt: excluded('source_updated_at'),
        updatedAt: excluded('updated_at'),
      },
    })
    .returning({ id: foods.id, sourceId: foods.sourceId, source: foods.source })

  const idByKey = new Map(out.map((r) => [`${r.source}:${r.sourceId}`, r.id]))
  const codes: { barcode: string; foodId: string }[] = []
  for (const f of byKey.values()) {
    const id = idByKey.get(`${f.source}:${f.sourceId}`)
    if (!id) continue
    for (const b of new Set([f.barcode, ...f.barcodeAliases].filter(Boolean) as string[])) codes.push({ barcode: b, foodId: id })
  }
  if (codes.length) await db.insert(foodBarcodes).values(codes).onConflictDoNothing()
  return out.map((r) => ({ id: r.id, sourceId: r.sourceId }))
}

/** A food the user may see: public and active, or their own contribution. */
function visibleTo(userId: string): SQL {
  return or(eq(foods.status, 'active'), eq(foods.createdBy, userId))!
}

export async function getFood(db: Db, userId: string, id: string): Promise<Food> {
  if (!z.uuid().safeParse(id).success) throw notFound('food')
  const [f] = await db.select().from(foods).where(and(eq(foods.id, id), visibleTo(userId))).limit(1)
  if (!f) throw notFound('food')
  return f
}

// ------------------------------------------------------------------- search --

export const searchSchema = z.object({
  q: z.string().trim().max(120).default(''),
  page: z.coerce.number().int().min(1).max(500).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
  /** 'protein': the most protein per kcal first (among foods that match) */
  sort: z.enum(['relevance', 'protein']).default('relevance'),
  source: z
    .string()
    .optional()
    .transform((s) => (s ? s.split(',').filter((x) => ['usda', 'off', 'swiss', 'tfda', 'csv', 'user'].includes(x)) : undefined)),
  hasBarcode: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => (v === undefined ? undefined : v === 'true')),
  complete: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
  category: z.string().trim().max(160).optional(),
  /** only products this user added */
  mine: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
})
export type SearchInput = z.infer<typeof searchSchema>

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => '\\' + c)

/** Catalogue categories with how many foods each holds, largest first (for browsing). */
// "Broccoli, raw" from three datasets is one food in a list; a name the search key cannot hold stays its own
const COPY_OF = sql`coalesce(nullif(${foods.searchText}, ''), ${foods.id}::text)`

/**
 * The food groups that have something in them, in the order people look for them (src/lib/foodGroups.ts),
 * then the largest categories of a table a server added itself (Taiwan's, a CSV). The categories of single
 * products from Open Food Facts are far too narrow for a list.
 */
export async function foodCategories(db: Db, userId: string) {
  const rows = await db
    .select({ category: foods.category, n: sql<number>`count(distinct ${COPY_OF})::int` })
    .from(foods)
    .where(and(visibleTo(userId), isNull(foods.duplicateOf), inArray(foods.source, ['usda', 'swiss', 'tfda', 'csv']), sql`${foods.category} is not null`))
    .groupBy(foods.category)
  const count = new Map<string, number>()
  const own: { name: string; count: number }[] = []
  for (const r of rows) {
    const g = groupOf(r.category as string)
    if (g) count.set(g, (count.get(g) ?? 0) + r.n)
    else if (r.n >= 2 && !r.category!.startsWith('Verschiedenes/')) own.push({ name: r.category as string, count: r.n })
  }
  return [...GROUP_ORDER.filter((name) => count.has(name)).map((name) => ({ name, count: count.get(name)! })), ...own.sort((a, b) => b.count - a.count).slice(0, 30)]
}

// Forms nobody means unless they type them: sorted after the plain food.
const STOPWORDS = new Set(['of', 'the', 'and', 'with', 'a', 'an', 'de', 'di', 'da', 'do', 'du', 'des', 'del', 'della', 'dei', 'd', 'la', 'le', 'les', 'el', 'il', 'lo', 'et', 'e', 'y', 'con', 'avec', 'com', 'mit', 'und', 'der', 'die', 'das', 'von'])
// Vietnamese searches: unaccented syllables collide with most of the list above (la = lá leaf, le = lê pear,
// da = da skin, do = đỏ red, de = dê goat, di = dì, du = đu đủ, d = đ, lo = lò/lọ, e = ê, y = ý, con = con
// classifier, com = cơm rice), so only words that cannot be Vietnamese food words stay:
//   va (và, and), voi (với, with), and English of / the / and / with (people mix English in).
// Left out on purpose: "an" (ăn, to eat: "đồ ăn vặt") and "a" (à/á).
const STOPWORDS_VI = new Set(['va', 'voi', 'of', 'the', 'and', 'with'])
// Whole words (plural and -d forms too), so "pie" never hits "pieces".
const UNUSUAL = ['pretzel', 'swirl', 'oil', 'dressing', 'dried', 'dehydrated', 'powder', 'freeze', 'frozen', 'canned', 'babyfood', 'infant', 'imitation', 'juice', 'nectar', 'sauce', 'chip', 'overripe', 'unripe', 'sweetened', 'concentrate', 'strained', 'fried', 'coated', 'breaded', 'cake', 'patty', 'patties', 'sandwich', 'salad', 'stick', 'scalloped', 'flavored', 'pie', 'soup', 'casserole', 'dip', 'melon', 'nugget', 'alaska', 'getrocknet', 'gedorrt', 'paniert', 'frittiert', 'pickled', 'fries', 'topping', 'sprouted', 'snack', 'cracker', 'glutinous', 'decaffeinated', 'baby']
// Words that mark the everyday version of a food; more of them ranks higher (English and Swiss German).
const STAPLE = ['raw', 'whole', 'plain', 'fresh', 'breast', 'rolled', 'ripe', 'skinless', 'boneless', 'brewed', 'roh', 'nature', 'naturell']
// what is meant where a word stands alone (or only with how it was made): the bean of that country, wheat flour, black tea
const KIND: Record<string, string[]> = { feijao: ['black'], feijoes: ['black'], frijoles: ['pinto'], frijol: ['pinto'], fagioli: ['kidney'], sugar: ['granulated', 'white'], flour: ['wheat', 'white', 'purpose'], tea: ['black'] }
// a few foods have an everyday kind that is not a general word: rice is usually white, an egg a whole one
const STAPLE_FOR: Record<string, string[]> = { chips: ['potato'], cheese: ['nfs'], rice: ['white'], reis: ['poliert'], egg: ['whole'], eggs: ['whole'], ei: ['whole'], potato: ['flesh'], potatoes: ['flesh'], mayonnaise: ['regular'], cream: ['heavy', 'whipping', 'fluid'] }
// and a few have dishes or drinks that carry their name: chocolate is the bar, mozzarella the cheese
const UNUSUAL_FOR: Record<string, string[]> = { pasta: ['squash', 'spinach', 'protein', 'whole', 'gluten'], chips: ['rice'], chocolate: ['milk', 'syrup', 'beverage', 'pudding', 'drink', 'cookie', 'cereal', 'mousse', 'topping', 'frosting', 'coated', 'covered', 'dairy', 'fondue'], mozzarella: ['tomato', 'basil'], 'sweet potato': ['leaves'], coriander: ['seed'], cilantro: ['seed'], mustard: ['greens', 'spinach', 'oil', 'dip', 'dressing'], mint: ['julep'], sugar: ['apples'], tea: ['herbal', 'iced'], burger: ['king'], hamburger: ['king'], 'ice cream': ['cone', 'cones'], lemonade: ['vodka', 'alcoholic', 'cran', 'hard', 'beverages'], steak: ['tartare', 'teriyaki', 'puerto'], cookie: ['dough', 'batter', 'free'], cookies: ['dough', 'batter', 'free'], meatball: ['meatless', 'puerto', 'soup'], meatballs: ['meatless', 'puerto', 'soup'], lasagna: ['meatless'], quesadilla: ['egg'], salad: ['carrots', 'spread', 'cabbage', 'tostada'], wrap: ['wonton'], oatmeal: ['fast', 'instant', 'cookie'], fries: ['home', 'sweet'] }
// how it was made, never what it is
const PREPARED = new Set(['raw', 'fresh', 'cooked', 'boiled', 'fried', 'baked', 'roasted', 'grilled', 'steamed', 'dried', 'frozen', 'canned', 'ground', 'gekocht', 'gekochtes', 'gekochte', 'gebraten', 'gegrillt', 'gebacken', 'frisch', 'frische', 'rohe', 'roh', 'whole', 'skim', 'skimmed', 'lowfat', 'plain'])
const HAN_KEY = /\p{Script=Han}/u
const reEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** `locale`: the person's language, so a record named in that language (Swiss database) ranks by that name. */
export async function searchFoods(db: Db, userId: string, input: SearchInput, locale?: string): Promise<{ items: Food[]; hasMore: boolean }> {
  const asWritten = outsideSearchKey(input.q) ? input.q.toLowerCase().replaceAll('ё', 'е').split(/\s+/).filter(Boolean).slice(0, 8) : null
  const key = asWritten ? '' : searchKey(input.q)
  const where: SQL[] = [visibleTo(userId), isNull(foods.duplicateOf)]
  if (input.source?.length) where.push(inArray(foods.source, input.source as Food['source'][]))
  if (input.hasBarcode !== undefined) where.push(input.hasBarcode ? sql`${foods.barcode} is not null` : isNull(foods.barcode))
  if (input.complete) where.push(sql`${foods.completeness} >= 0.75`)
  const group = input.category ? groupParts(input.category) : null
  if (input.category) {
    where.push(
      group
        ? or(inArray(foods.category, group.names), ...(group.swiss ? [sql`${foods.category} ~ ${group.swiss}`] : []))!
        : sql`${foods.category} ilike ${'%' + escapeLike(input.category) + '%'}`,
    )
  }
  if (input.mine) where.push(eq(foods.createdBy, userId))

  // one letter off, and nothing here is called what was typed: "aple" means apple, not maple. In English a food has to
  // have a word that starts like it; elsewhere words are joined ("nuss" in "Haselnuss"), so anywhere will do
  // (a name of several words that is known as a whole is spelled right: "yogurt bianco")
  const fixes = new Map(((locale && locale !== 'en' ? englishFor(key, locale) : englishNames(key)).length ? [] : key.split(' ')).flatMap((w) => { const r = respell(w, locale); return r ? [[w, r] as const] : [] }))
  for (const w of fixes.keys()) {
    const named = !locale || locale === 'en' ? sql`${foods.searchText} ~ ${'\\m' + w}` : sql`${foods.searchText} like ${'%' + w + '%'}`
    if ((await db.select({ id: foods.id }).from(foods).where(and(...where, named)).limit(1)).length) fixes.delete(w)
  }
  if (fixes.size) return searchFoods(db, userId, { ...input, q: key.split(' ').map((w) => fixes.get(w) ?? w).join(' ') }, locale)

  // protein per kcal; rows with almost no energy (broken records, water) do not get to win
  const energyCol = sql`(${foods.nutrients} ->> 'energy')::float`
  const proteinDensity = sql`(case when ${energyCol} >= 10 then (${foods.nutrients} ->> 'protein')::float / ${energyCol} end) desc nulls last`
  let order: SQL[]
  // the match itself: every word, or (only when those do not fill the page) also words that look alike
  let exact: SQL | null = null
  let alike: SQL | null = null
  const eaten = db
    .select({ foodId: diaryEntries.foodId, n: sql<number>`count(*)`.as('n') })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), sql`${diaryEntries.date} > current_date - 120`))
    .groupBy(diaryEntries.foodId)
    .as('eaten')
  if (key) {
    // connecting words never have to match ("petto di pollo", "flocons d'avoine", "milk of ...")
    const words = key.split(' ').filter((t) => t.length > 0)
    const stop = locale === 'vi' ? STOPWORDS_VI : STOPWORDS
    const content = words.filter((t) => !stop.has(t))
    const picked = content.length ? content : words
    const tokens = (locale === 'vi' ? vietnameseTokens(picked) : picked).slice(0, 8)
    const like = (w: string) => sql`${foods.searchText} like ${'%' + escapeLike(w) + '%'}`
    // each word, or its English equivalent ("haferflocken" -> "oats"), must appear. A name of several words is one
    // thing ("fromage blanc" is no white cheese, "pomme de terre" no apple), also with more around it ("yaourt nature sucré")
    const named = (w: string) => (locale && locale !== 'en' ? englishFor(w, locale) : englishNames(w))
    const whole = words.length > 1 ? named(key) : []
    const parts: { typed: string[]; en: string[] }[] = []
    if (whole.length) parts.push({ typed: tokens, en: whole })
    else if (locale === 'vi' || locale?.startsWith('zh')) parts.push(...tokens.map((t) => ({ typed: [t], en: englishFor(t, locale) })))
    else
      for (let i = 0; i < words.length && parts.length < 8; ) {
        let n = Math.min(5, words.length - i)
        while (n > 1 && !named(words.slice(i, i + n).join(' ')).length) n--
        const typed = words.slice(i, i + n).filter((w) => picked.includes(w))
        if (typed.length) parts.push({ typed, en: n > 1 ? named(words.slice(i, i + n).join(' ')) : englishFor(typed[0], locale) })
        i += n
      }
    const has = (a: string) => sql`(${sql.join(a.split(' ').map(like), sql` and `)})`
    // the halves of "Nusskuchen" as whole words, in a food that starts with one of them: no doughnut, and no candy with nuts
    const wordRe = (w: string) => `${reEscape(w).replace(/y$/, '(y|ies)')}(s|es)?`
    const hasWords = (a: string) => {
      const ws = a.split(' ')
      return sql`(${has(a.replace(/y\b/g, ''))} and ${sql.join([`^((beverages|nuts|fish|seeds|light|sweet|\\w+ or),? )?(${[ws[0], ws.at(-1)!, ...(a.endsWith('ice cream') ? ['ice'] : [])].map(wordRe).join('|')})\\M`, ...ws.map((w) => `\\m${wordRe(w)}\\M`)].map((re) => sql`${foods.searchText} ~ ${re}`), sql` and `)})`
    }
    const either = (own: SQL, en: string[], split = false) => (en.length ? sql`(${own} or ${sql.join(en.map(split ? hasWords : has), sql` or `)})` : own)
    const split = (p: { typed: string[] }) => p.typed.length === 1 && isCompound(p.typed[0], locale)
    const tokensMatch = sql.join(
      parts.map((p) => either(p.typed.length > 1 ? sql`(${sql.join(p.typed.map((t) => either(like(t), englishFor(t, locale))), sql` and `)})` : like(p.typed[0]), p.en, split(p))),
      sql` and `,
    )
    // a food that is called what was typed, or has the name's own translation, not just that of its single words
    const names = parts.filter((p) => p.typed.length > 1).map((p) => either(has(p.typed.join(' ')), p.en))
    // the same query in English, for ranking
    const en = parts.map((p) => p.en[0] ?? p.typed.join(' ')).join(' ')
    // what the word means on its own; it may add that food to the list, and never takes one away
    const best = bestFor(key, en, locale)
    const isBest = best ? sql`(${has(best)} and replace(${foods.searchText}, ',', '') like ${escapeLike(best) + '%'})` : sql`false`
    const allTokens = best ? sql`((${tokensMatch}) or ${isBest})` : tokensMatch
    exact = sql`(${allTokens})`
    // trigram word similarity, so "protien" still finds "protein". The operator and not the function: only
    // the operator can use the trigram index (#118). Its limit is set below.
    alike = sql`((${allTokens}) or ${key} <% ${foods.searchText})`
    const howMade = (t: string) => PREPARED.has(t) || PREPARED.has(englishFor(t, locale)[0] ?? '')
    // the word that names the food: in "2% milk" that is the milk, in "fried egg" the egg
    const head = tokens.find((t) => !/^[\d%.,/]+$/.test(t) && !howMade(t)) ?? tokens[0]
    const first = parts.find((p) => p.typed.includes(head))?.en[0] ?? head
    const alone = tokens.filter((t) => !howMade(t)).length === 1
    // a word that was asked for, in any language, is not unusual: 巧克力牛奶 is chocolate milk
    const asked = parts.flatMap((p) => p.en).join(' ')
    const unusual = [...UNUSUAL, ...(parts.some(split) ? ['dry', 'mix', 'instant'] : []), ...(alone ? [...new Set([head, first])].flatMap((w) => (Object.hasOwn(UNUSUAL_FOR, w) ? UNUSUAL_FOR[w] : [])) : []), ...(words.length > 1 && Object.hasOwn(UNUSUAL_FOR, en) ? UNUSUAL_FOR[en] : [])].filter((w) => !key.includes(w.slice(0, 5)) && !first.includes(w.slice(0, 5)) && !(HAN_KEY.test(key) && asked.includes(w)))
    const staple = [...STAPLE, ...new Set([head, first].flatMap((w) => (Object.hasOwn(STAPLE_FOR, w) ? STAPLE_FOR[w] : []))), ...(alone ? [...new Set([head, first])].flatMap((w) => (Object.hasOwn(KIND, w) ? KIND[w] : [])) : [])].filter((w) => !key.includes(w))
    // names compared without commas, word by word: "chicken breast" is the start of "Chicken, breast, raw",
    // and "salmon" is not the start of "Salmonberries"
    const plain = sql`regexp_replace(${foods.searchText}, ',', '', 'g')`
    // the catalogue is named in English and German. Elsewhere one word that has a translation means the food
    // itself: "pan" is bread, not "Pan dulce", and "huevo" an egg, not "Huevos rancheros"
    const abroad = !!locale && locale !== 'en' && locale !== 'de' && words.length === 1 && en !== key
    const startsWith = (w: string) => sql`${plain} ~ ${'^' + reEscape(w) + '(s|es)?\\M'}`
    order = [
      sql`(case when ${allTokens} then 1 else 0 end) desc`,
      // among look-alikes the closest first, in coarse steps: "peanut buter" means the butter, not raw peanuts
      sql`(case when ${allTokens} then 1 else round(word_similarity(${key}, ${foods.searchText})::numeric, 1) end) desc`,
      // lifters ask "which of these gives me the most protein for the calories?"
      ...(input.sort === 'protein' ? [proteinDensity] : []),
      // what this person actually eats beats any catalogue guess
      sql`coalesce(${eaten.n}, 0) desc`,
      // a food this person made that is called this: "Mi ensalada", "Homemade lemonade"
      sql`(case when ${foods.createdBy} = ${userId} and ${foods.searchText} ~ ${'\\m' + reEscape(key) + '(s|es)?$'} then 1 else 0 end) desc`,
      ...(best ? [sql`(case when ${isBest} then 1 else 0 end) desc`] : []),
      // "Migros Lachsfilet" carries the German word itself
      ...(parts.some(split) ? [sql`(case when ${sql.join(parts.map((p) => like(p.typed[0])), sql` and `)} then 1 else 0 end) desc`] : []),
      ...names.map((n) => sql`(case when ${n} then 1 else 0 end) desc`),
      // the plain food first: "chicken breast" means the meat, not fried coated breast or a salad, unless asked for
      ...(unusual.length ? [sql`(case when ${foods.searchText} ~ ${'\\m(' + unusual.join('|') + ')(s|es|d|ed)?\\M'} then 1 else 0 end) asc`] : []),
      // a record that does not know its calories (43 lab samples: "Oil, olive, extra light") never stands before one that does
      sql`(case when ${foods.nutrients} ? 'energy' then 0 else 1 end) asc`,
      // what was typed beats its translation: "Haferflocken" lists the Swiss record before "Oats";
      // in French "pomme" is the name of an apple, not the start of "Pommes frites"
      sql`(case when ${locale && locale !== 'en' ? sql`lower(${locale === 'zh-Hant' ? sql`coalesce(${foods.names} ->> 'zh-Hant', ${foods.names} ->> 'zh-TW')` : sql`${foods.names} ->> ${locale}`}) ~ ${'^' + reEscape(input.q.trim().toLowerCase()) + '(s|es)?\\s*(,|\\(|$)'}` : sql`false`} then 3 when ${startsWith(key)} then ${sql.raw(abroad ? '1' : '2')} when ${startsWith(en)} then 1 else 0 end) desc`,
      // "milk whole" should list milk before "yogurt, whole milk": the name starts with the first word
      sql`(case when ${startsWith(head)} or ${startsWith(first)} then 1 else 0 end) desc`,
      // the everyday form: "chicken" means a raw breast, "oats" rolled, "banana" ripe, not overripe
      ...(staple.length ? [sql`regexp_count(${foods.searchText}, ${'\\m(' + staple.join('|') + ')\\M'}) desc`] : []),
      sql`greatest(word_similarity(${key}, ${foods.searchText}), word_similarity(${en}, ${foods.searchText})) desc`,
      sql`length(${foods.searchText}) asc`,
      desc(foods.completeness),
    ]
  } else if (asWritten) {
    // no index for this, but it is rare, and the right foods late beat the wrong ones at once
    const written = sql`replace(lower(${foods.name} || ' ' || coalesce(${foods.brand}, '') || ' ' || ${foods.names}::text), 'ё', 'е')`
    for (const w of asWritten) where.push(sql`${written} like ${'%' + escapeLike(w) + '%'}`)
    order = [
      ...(input.sort === 'protein' ? [proteinDensity] : []),
      sql`(case when replace(lower(${foods.name}), 'ё', 'е') like ${escapeLike(asWritten.join(' ')) + '%'} then 0 else 1 end)`,
      sql`length(${foods.name})`,
      desc(foods.completeness),
      sql`${foods.id}`,
    ]
  } else {
    // looking through a group: what this person eats, then the everyday foods, those named in their language
    // before the others, plain ones first ("Apple, raw" is short, its forty variants are not)
    order = [
      ...(input.sort === 'protein' ? [proteinDensity] : []),
      ...(group
        ? [
            sql`coalesce(${eaten.n}, 0) desc`,
            ...(group.everyday ? [sql`(case when ${foods.searchText} ~ ${group.everyday} then 0 else 1 end)`] : []),
            sql`(case when ${foods.language} = ${locale ?? 'en'} or ${foods.names} ? ${locale ?? 'en'} then 0 else 1 end)`,
            sql`(case when ${foods.searchText} ~ ${'\\m(' + UNUSUAL.join('|') + ')(s|es|d|ed)?\\M'} then 1 else 0 end)`,
            sql`length(${foods.name})`,
          ]
        : []),
      desc(foods.completeness),
      sql`${foods.name}`,
    ]
  }
  if (!key && !group) {
    const rows = await db
      .select()
      .from(foods)
      .where(and(...where))
      .orderBy(...order)
      .limit(input.pageSize + 1)
      .offset((input.page - 1) * input.pageSize)
    return { items: rows.slice(0, input.pageSize), hasMore: rows.length > input.pageSize }
  }
  // the same food from three USDA datasets ("Broccoli, raw" x3) shows once, the best-ranked copy.
  // Done in SQL so page 2 continues where page 1 stopped instead of repeating hidden copies.
  // a final tiebreak keeps equally good results in the same order on every page
  const ranking = sql.join([...order, sql`${foods.id}`], sql`, `)
  // ranked as ids and names only: a common word matches thousands of foods, and carrying every column
  // of each through two sorts was most of the time (#118)
  const page = (match: SQL | null) =>
    db.transaction(async (tx) => {
      // for this query only: how alike a word must be, and no compiling of a query that runs once
      await tx.execute(sql`select set_config('pg_trgm.word_similarity_threshold', '0.45', true), set_config('jit', 'off', true)`)
      const ranked = tx
        .select({ id: foods.id, copyOf: sql<string>`${COPY_OF}`.as('copy_of'), pos: sql<number>`row_number() over (order by ${ranking})`.as('pos') })
        .from(foods)
        .leftJoin(eaten, eq(eaten.foodId, foods.id))
        .where(match ? and(...where, match) : and(...where))
        .as('ranked')
      const copies = tx
        .select({ id: ranked.id, pos: ranked.pos, copy: sql<number>`row_number() over (partition by ${ranked.copyOf} order by ${ranked.pos})`.as('copy') })
        .from(ranked)
        .as('copies')
      const hits = tx
        .select({ id: copies.id, pos: copies.pos })
        .from(copies)
        .where(sql`${copies.copy} = 1`)
        .orderBy(copies.pos)
        .limit(input.pageSize + 1)
        .offset((input.page - 1) * input.pageSize)
        .as('hits')
      return (await tx.select({ food: foods }).from(hits).innerJoin(foods, eq(foods.id, hits.id)).orderBy(hits.pos)).map((r) => r.food)
    })
  // look-alikes always rank below foods with every word, so while those fill the page they change nothing
  let items = await page(exact)
  if (!key) return { items: items.slice(0, input.pageSize), hasMore: items.length > input.pageSize }
  // a word of three letters is like far too many others: "oat" is no Oaxaca cheese and no "meat only". Once a few
  // foods really have it, those are the answer (asked the same way on every page)
  const sure = key.length <= 3 && (await db.select({ id: foods.id }).from(foods).where(and(...where, exact!)).limit(3)).length === 3
  if (items.length <= input.pageSize && !sure) items = await page(alike!)
  return { items: items.slice(0, input.pageSize), hasMore: items.length > input.pageSize }
}

export async function rememberSearch(db: Db, userId: string, q: string) {
  const query = q.trim().slice(0, 120)
  if (query.length < 2) return
  await db
    .insert(recentSearches)
    .values({ userId, query })
    .onConflictDoUpdate({ target: [recentSearches.userId, recentSearches.query], set: { createdAt: new Date() } })
  // keep the newest 15
  await db.execute(sql`
    delete from recent_searches where user_id = ${userId} and id not in (
      select id from recent_searches where user_id = ${userId} order by created_at desc limit 15)`)
}

export async function recentSearchList(db: Db, userId: string): Promise<string[]> {
  const rows = await db.select({ q: recentSearches.query }).from(recentSearches).where(eq(recentSearches.userId, userId)).orderBy(desc(recentSearches.createdAt)).limit(15)
  return rows.map((r) => r.q)
}

/** Explicit search of a live provider (never per keystroke). Results are stored locally so they get stable ids. */
export async function searchExternal(db: Db, userId: string, providerId: string, q: string, opts: { countryTag?: string } = {}): Promise<Food[]> {
  const p = searchProvider(providerId)
  if (!p?.search) throw new HttpError(400, 'provider_unavailable', 'This provider is not enabled on this server')
  if (q.trim().length < 2) return []
  let found: NormalizedFood[]
  try {
    found = await p.search(q.trim(), { pageSize: 20, countryTag: opts.countryTag })
  } catch (e) {
    throw providerHttpError(e)
  }
  if (!p.persistable || found.length === 0) return []
  // the search service runs days behind and knows no traces: it adds products, and changes one we have
  // only when its record is the newer one
  const have = new Map(
    (await db.select({ id: foods.id, source: foods.source, sourceId: foods.sourceId, at: foods.sourceUpdatedAt, scores: foods.scores }).from(foods).where(and(eq(foods.source, found[0].source), inArray(foods.sourceId, found.map((f) => f.sourceId))))).map((r) => [r.sourceId, r]),
  )
  const write = found.flatMap((f) => {
    const old = have.get(f.sourceId)
    if (!old) return [f]
    if (old.at && (!f.sourceUpdatedAt || f.sourceUpdatedAt <= old.at)) return []
    return [{ ...f, scores: { ...old.scores, ...f.scores } }]
  })
  const added = new Map((await upsertFoods(db, write)).map((r) => [r.sourceId, r.id]))
  const ids = found.flatMap((f) => {
    const id = added.get(f.sourceId) ?? have.get(f.sourceId)?.id
    return id ? [{ id }] : []
  })
  const rows = await db.select().from(foods).where(and(inArray(foods.id, ids.map((i) => i.id)), visibleTo(userId)))
  const order = new Map(ids.map((r, i) => [r.id, i]))
  return rows.sort((a, b) => order.get(a.id)! - order.get(b.id)!)
}

function providerHttpError(e: unknown): HttpError {
  if (e instanceof ProviderError) {
    const status = e.kind === 'rate_limited' ? 429 : e.kind === 'not_configured' ? 400 : e.kind === 'timeout' ? 504 : 502
    return new HttpError(status, `provider_${e.kind}`, e.message)
  }
  return new HttpError(502, 'provider_error', (e as Error).message)
}

// ------------------------------------------------------------------ barcode --

export type BarcodeResult =
  | { status: 'found'; origin: 'local' | 'provider'; provider?: string; food: Food }
  | { status: 'found_transient'; provider: string; food: NormalizedFood }
  | { status: 'not_found'; barcode: string; providerErrors: string[] }
  | { status: 'invalid' }

const negativeCache = new Map<string, number>()
const inflight = new Map<string, Promise<BarcodeResult>>()
const NEGATIVE_TTL = 10 * 60_000

export function clearBarcodeCaches() {
  refreshTried.clear()
  negativeCache.clear()
  inflight.clear()
}

async function localBarcode(db: Db, userId: string, keys: string[]): Promise<Food | null> {
  const rows = await db
    .select({ food: foods })
    .from(foodBarcodes)
    .innerJoin(foods, eq(foods.id, foodBarcodes.foodId))
    .where(and(inArray(foodBarcodes.barcode, keys), visibleTo(userId)))
    // your own product first (a copy you filled in wins over the catalogue's gaps), then originals, then the most complete
    .orderBy(sql`(case when ${foods.createdBy} = ${userId} then 0 else 1 end)`, sql`(case when ${foods.duplicateOf} is null then 0 else 1 end)`, desc(foods.completeness))
    .limit(1)
  return rows[0]?.food ?? null
}

const REFRESH_AFTER = 7 * 86_400_000
/** tried a moment ago (and failed, or nothing came back): not again on every scan */
const refreshTried = new Map<string, number>()

/** An Open Food Facts product whose label was read more than a week ago: people correct them there (#135). */
function isStale(f: Food, now = Date.now()): boolean {
  if (f.source !== 'off' || !config().OFF_ENABLED) return false
  if (now - (f.importedAt?.getTime() ?? 0) < REFRESH_AFTER) return false
  return now - (refreshTried.get(f.id) ?? 0) > NEGATIVE_TTL
}

/**
 * Reads an Open Food Facts product again and stores what it says now. What is already in the diary
 * keeps its numbers (entries carry their own copy). A product that is gone there, or came back
 * without a name, leaves ours as it is.
 */
export async function refreshFood(db: Db, userId: string, f: Food): Promise<Food | null> {
  if (f.source !== 'off') throw new HttpError(400, 'not_refreshable', 'Only products from Open Food Facts can be updated')
  const off = barcodeProviders().find((p) => p.id === 'off')
  if (!off?.lookupBarcode) throw new HttpError(400, 'provider_unavailable', 'Open Food Facts is switched off on this server')
  refreshTried.set(f.id, Date.now())
  if (refreshTried.size > 5000) refreshTried.clear()
  let found: NormalizedFood | null
  try {
    found = await off.lookupBarcode(f.sourceId)
  } catch (e) {
    throw providerHttpError(e)
  }
  if (!found) return null
  // the same record, even where the provider writes the code with another number of zeros in front
  await upsertFoods(db, [{ ...found, sourceId: f.sourceId }])
  return getFood(db, userId, f.id)
}

/**
 * Local catalogue first; then each configured provider once. Concurrent scans of the same
 * code share one request, and misses are remembered for ten minutes so a product that is
 * not in Open Food Facts is not re-queried on every scan.
 */
export async function lookupBarcode(db: Db, userId: string, raw: string, format?: BarcodeFormat): Promise<BarcodeResult> {
  const n = normalizeBarcode(raw, format)
  if (!n) return { status: 'invalid' }
  const keys = allBarcodeKeys(n)
  const local = await localBarcode(db, userId, keys)
  if (local) {
    if (!isStale(local)) return { status: 'found', origin: 'local', food: local }
    // wait a moment for the corrected label, but never keep someone at the shelf waiting: a slow answer
    // is stored when it comes and shows on the next scan
    const fresh = await Promise.race([refreshFood(db, userId, local).catch(() => null), new Promise<null>((r) => setTimeout(r, 2500, null))])
    return fresh ? { status: 'found', origin: 'provider', provider: 'Open Food Facts', food: fresh } : { status: 'found', origin: 'local', food: local }
  }

  const neg = negativeCache.get(n.canonical)
  if (neg && neg > Date.now()) return { status: 'not_found', barcode: n.canonical, providerErrors: [] }

  const pending = inflight.get(n.canonical)
  if (pending) return pending
  const p = (async (): Promise<BarcodeResult> => {
    const errors: string[] = []
    for (const provider of barcodeProviders()) {
      if (!provider.lookupBarcode) continue
      try {
        const found = await provider.lookupBarcode(n.canonical)
        if (!found) continue
        if (!provider.persistable) return { status: 'found_transient', provider: provider.name, food: found }
        if (!found.barcode) found.barcode = n.canonical
        found.barcodeAliases = [...new Set([...found.barcodeAliases, ...keys])]
        await upsertFoods(db, [found])
        const stored = await localBarcode(db, userId, keys)
        if (stored) return { status: 'found', origin: 'provider', provider: provider.name, food: stored }
      } catch (e) {
        errors.push(e instanceof ProviderError ? `${e.provider}: ${e.message}` : String((e as Error).message))
      }
    }
    // only cache a clean miss; a provider error should be retried
    if (errors.length === 0) negativeCache.set(n.canonical, Date.now() + NEGATIVE_TTL)
    return { status: 'not_found', barcode: n.canonical, providerErrors: errors }
  })()
  inflight.set(n.canonical, p)
  try {
    return await p
  } finally {
    inflight.delete(n.canonical)
  }
}

// --------------------------------------------------------------- duplicates --

/**
 * Candidate duplicates of a record: same barcode from another source, or same normalised
 * name+brand with energy within 10 %. Similar names alone never count. Nothing is merged
 * automatically; a moderator confirms with markDuplicate().
 */
export async function findDuplicates(db: Db, userId: string, id: string): Promise<Food[]> {
  const f = await getFood(db, userId, id)
  const out = new Map<string, Food>()
  const codes = (await db.select({ b: foodBarcodes.barcode }).from(foodBarcodes).where(eq(foodBarcodes.foodId, f.id))).map((r) => r.b)
  if (codes.length) {
    const rows = await db
      .selectDistinct({ food: foods })
      .from(foodBarcodes)
      .innerJoin(foods, eq(foods.id, foodBarcodes.foodId))
      .where(and(inArray(foodBarcodes.barcode, codes), sql`${foods.id} <> ${f.id}`, visibleTo(userId)))
    for (const r of rows) out.set(r.food.id, r.food)
  }
  const key = dedupeKey(f.name, f.brand)
  const similar = await db
    .select()
    .from(foods)
    .where(and(sql`${foods.id} <> ${f.id}`, visibleTo(userId), sql`similarity(${foods.searchText}, ${f.searchText}) > 0.6`))
    .limit(50)
  for (const s of similar) {
    if (dedupeKey(s.name, s.brand) !== key) continue
    const e1 = f.nutrients.energy
    const e2 = s.nutrients.energy
    if (e1 === undefined || e2 === undefined) continue
    if (Math.abs(e1 - e2) <= 0.1 * Math.max(e1, e2, 1)) out.set(s.id, s)
  }
  return [...out.values()]
}

export async function markDuplicate(db: Db, id: string, duplicateOf: string | null) {
  if (id === duplicateOf) throw new HttpError(400, 'invalid', 'A record cannot duplicate itself')
  const [r] = await db.update(foods).set({ duplicateOf, updatedAt: new Date() }).where(eq(foods.id, id)).returning()
  if (!r) throw notFound('food')
  return r
}

// ------------------------------------------------------------- contributions --

const servingInput = z.object({
  label: z.string().trim().min(1).max(80),
  quantity: z.number().positive().max(100000),
  unit: z.enum(['g', 'ml']),
})

export const contributionSchema = z.object({
  name: z.string().trim().min(1).max(200),
  brand: z.string().trim().max(120).nullish(),
  category: z.string().trim().max(120).nullish(),
  barcode: z.string().trim().max(20).nullish(),
  basisUnit: z.enum(['g', 'ml']),
  /** per 100 g / 100 ml, canonical units; leave a nutrient out when the label does not state it */
  nutrients: z.record(z.string(), z.number().min(0).max(100000)),
  servings: z.array(servingInput).max(10).default([]),
  packageQuantity: z.number().positive().max(1_000_000).nullish(),
  density: z.number().positive().max(5).nullish(),
  ingredientsText: z.string().max(4000).nullish(),
  /** a copy of a catalogue food, filled in by hand (TestFlight: "copy and edit it as your own"): it may share the barcode */
  copyOf: z.string().uuid().nullish(),
})

export async function contributeFood(db: Db, user: User, input: z.infer<typeof contributionSchema>): Promise<Food> {
  let bc = null
  if (input.barcode) {
    bc = normalizeBarcode(input.barcode)
    if (!bc) throw new HttpError(400, 'invalid_barcode', 'That barcode is not a valid EAN/UPC code')
    const existing = await localBarcode(db, user.id, allBarcodeKeys(bc))
    // a copy may keep the barcode of the food it copies; your own product with it stays one of a kind
    if (existing && !(input.copyOf && existing.createdBy !== user.id))
      throw new HttpError(409, 'barcode_exists', 'A product with this barcode already exists', { foodId: existing.id })
  }
  const nutrients = cleanNutrients(input.nutrients)
  if (nutrients.energy === undefined) throw new HttpError(400, 'energy_required', 'Energy (kcal) is required')
  const quality = energyLooksInconsistent(nutrients) ? ['energy_inconsistent'] : []
  // a copy keeps what the form can not show: above all the allergens, or their warning would be gone. The
  // names in other languages belong to the old name, and a value's mark ("less than") to the old value.
  const src = input.copyOf ? await getFood(db, user.id, input.copyOf).catch(() => null) : null
  const names = src && src.name === input.name ? src.names : {}
  const { allergens, traces } = src?.scores ?? {}
  const servings = input.servings.map((s, i) => ({ id: `s${i + 1}`, ...s }))
  const [row] = await db
    .insert(foods)
    .values({
      source: 'user',
      sourceId: crypto.randomUUID(),
      name: input.name,
      brand: input.brand ?? null,
      category: input.category ?? null,
      barcode: bc?.canonical ?? null,
      basisUnit: input.basisUnit,
      nutrients,
      nutrientFlags: Object.fromEntries(Object.entries(src?.nutrientFlags ?? {}).filter(([c]) => nutrients[c as NutrientCode] === src!.nutrients[c as NutrientCode])),
      names,
      scores: { ...(allergens ? { allergens } : {}), ...(traces ? { traces } : {}) },
      density: input.density ?? null,
      servings,
      defaultServingId: servings[0]?.id ?? null,
      packageQuantity: input.packageQuantity ?? null,
      packageUnit: input.packageQuantity ? input.basisUnit : null,
      ingredientsText: input.ingredientsText ?? src?.ingredientsText ?? null,
      license: LICENSES.user.id,
      attribution: LICENSES.user.attribution,
      completeness: completeness(nutrients),
      qualityFlags: quality,
      // admins publish directly; everyone else waits for review but can use it right away
      status: user.role === 'admin' ? 'active' : 'pending',
      createdBy: user.id,
      searchText: searchKey(input.name, input.brand, ...Object.values(names ?? {})),
    })
    .returning()
  if (bc) await db.insert(foodBarcodes).values(allBarcodeKeys(bc).map((b) => ({ barcode: b, foodId: row.id }))).onConflictDoNothing()
  return row
}

async function ownFood(db: Db, user: User, id: string) {
  const [f] = await db.select().from(foods).where(and(eq(foods.id, id), eq(foods.source, 'user'))).limit(1)
  if (!f || (f.createdBy !== user.id && user.role !== 'admin')) throw new HttpError(404, 'not_found', 'No food of yours with this id')
  return f
}

/**
 * Portions keep their id through an edit: recipes, the last portion and "Undo" name them by it ("2 × s1"),
 * and it must never turn into another portion because one before it was taken out. The same name is the
 * same portion, resized; else the same size is the same portion, renamed; else the first one, which is the
 * one the form shows, stays the first one.
 */
export function sameServingIds<S extends { label: string; quantity: number; unit: string }>(before: Serving[], next: S[]): (S & { id: string })[] {
  const free = new Set(before)
  const ids: (string | undefined)[] = next.map(() => undefined)
  const pass = (same: (b: Serving, s: S, i: number) => boolean) =>
    next.forEach((s, i) => {
      const b = ids[i] ? undefined : [...free].find((b) => same(b, s, i))
      if (!b) return
      free.delete(b)
      ids[i] = b.id
    })
  pass((b, s) => b.label === s.label)
  pass((b, s) => b.quantity === s.quantity && b.unit === s.unit)
  pass((b, _s, i) => i === 0 && b === before[0])
  let n = Math.max(0, ...before.map((b) => Number(/^s(\d+)$/.exec(b.id)?.[1] ?? 0)))
  return next.map((s, i) => ({ ...s, id: ids[i] ?? `s${++n}` }))
}

/** Change a product you added. Others see the change after review again, unless an admin made it. */
export async function updateContribution(db: Db, user: User, id: string, input: z.infer<typeof contributionSchema>): Promise<Food> {
  const before = await ownFood(db, user, id)
  let bc = null
  if (input.barcode) {
    bc = normalizeBarcode(input.barcode)
    if (!bc) throw new HttpError(400, 'invalid_barcode', 'That barcode is not a valid EAN/UPC code')
    const existing = await localBarcode(db, user.id, allBarcodeKeys(bc))
    if (existing && existing.id !== id) throw new HttpError(409, 'barcode_exists', 'A product with this barcode already exists', { foodId: existing.id })
  }
  const nutrients = cleanNutrients(input.nutrients)
  if (nutrients.energy === undefined) throw new HttpError(400, 'energy_required', 'Energy (kcal) is required')
  const names = input.name === before.name ? before.names : {}
  const servings = sameServingIds(before.servings, input.servings)
  const [row] = await db
    .update(foods)
    .set({
      name: input.name,
      brand: input.brand ?? null,
      category: input.category ?? null,
      barcode: bc?.canonical ?? null,
      basisUnit: input.basisUnit,
      nutrients,
      density: input.density ?? null,
      servings,
      defaultServingId: servings[0]?.id ?? null,
      packageQuantity: input.packageQuantity ?? null,
      packageUnit: input.packageQuantity ? input.basisUnit : null,
      ingredientsText: input.ingredientsText ?? before.ingredientsText,
      completeness: completeness(nutrients),
      qualityFlags: energyLooksInconsistent(nutrients) ? ['energy_inconsistent'] : [],
      status: user.role === 'admin' ? before.status : 'pending',
      // names in other languages belong to the old name: a new one replaces them all
      names,
      searchText: searchKey(input.name, input.brand, ...Object.values(names ?? {})),
      updatedAt: new Date(),
    })
    .where(eq(foods.id, id))
    .returning()
  await db.delete(foodBarcodes).where(eq(foodBarcodes.foodId, id))
  if (bc) await db.insert(foodBarcodes).values(allBarcodeKeys(bc).map((b) => ({ barcode: b, foodId: id }))).onConflictDoNothing()
  return row
}

/** Delete a product you added. Diary entries keep their own copy of the values, so no day changes. */
export async function deleteContribution(db: Db, user: User, id: string) {
  await ownFood(db, user, id)
  await db.delete(foods).where(eq(foods.id, id))
}

export async function pendingContributions(db: Db) {
  // own foods brought over from another app are private: they are not offered for review
  return db.select().from(foods).where(and(eq(foods.status, 'pending'), notLike(foods.sourceId, 'import:%'))).orderBy(foods.createdAt).limit(200)
}

export async function reviewContribution(db: Db, id: string, decision: 'approve' | 'reject', note: string | null) {
  const [r] = await db
    .update(foods)
    .set({ status: decision === 'approve' ? 'active' : 'rejected', reviewNote: note, updatedAt: new Date() })
    .where(and(eq(foods.id, id), eq(foods.source, 'user')))
    .returning()
  if (!r) throw notFound('contribution')
  return r
}

/** API shape of a catalogue record. */
export function foodDto(f: Food) {
  const { searchText: _s, importRunId: _r, ...rest } = f
  return rest
}
