// Supplements: catalogue (DSLD imports + users' own products), the user's stack with a
// schedule, and intake history. Intakes snapshot the label and store their nutrient
// contribution, computed only from declared or exactly calculated amounts.

import { and, asc, desc, eq, gte, inArray, isNull, lte, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { supplementIngredients, supplementIntakes, supplements, userSupplements, type SupplementSnapshot } from '@/db/schema'
import { allBarcodeKeys, normalizeBarcode } from '@/lib/barcode'
import { HttpError, notFound } from '@/server/http'
import type { User } from '@/server/session'
import { searchKey } from '../foods/text'
import { LICENSES } from '../sources/licenses'
import type { NormalizedSupplement } from '../sources/dsld'
import { normalizeIngredient, supplementContribution } from './normalize'
import { supplementEnglishFor } from './terms'
import { mergeNames, supplementSearchText } from '@/lib/supplements/translation'
import { lockTranslationWrites } from '@/lib/supplements/translation-lock'

export type Supplement = typeof supplements.$inferSelect
export type SupplementIngredient = typeof supplementIngredients.$inferSelect

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

const uuidOk = (id: string) => z.uuid().safeParse(id).success

function visibleTo(userId: string): SQL {
  return or(isNull(supplements.ownerId), eq(supplements.ownerId, userId))!
}

// ------------------------------------------------------------------ catalogue --

async function upsertOne(tx: Tx, s: NormalizedSupplement, ownerId: string | null): Promise<string> {
  await lockTranslationWrites(tx)
  // a re-import without translations keeps the reviewed names already stored (C)
  const [existing] = await tx
    .select({ names: supplements.names })
    .from(supplements)
    .where(and(eq(supplements.source, s.source), eq(supplements.sourceId, s.sourceId)))
    .limit(1)
  const names = mergeNames(s.names ?? {}, existing?.names ?? {})
  const values = {
    ownerId,
    source: s.source,
    sourceId: s.sourceId,
    brand: s.brand,
    name: s.name,
    category: s.category,
    form: s.form,
    servingQuantity: s.servingQuantity,
    servingUnit: s.servingUnit,
    servingWeightG: s.servingWeightG,
    servingsPerContainer: s.servingsPerContainer,
    barcode: s.barcode,
    license: s.license,
    attribution: s.attribution,
    sourceUrl: s.sourceUrl,
    names,
    searchText: searchKey(s.name, s.brand),
    updatedAt: new Date(),
  }
  const [row] = await tx
    .insert(supplements)
    .values(values)
    .onConflictDoUpdate({ target: [supplements.source, supplements.sourceId], set: values })
    .returning({ id: supplements.id })
  // the ingredient rows are replaced, but a translation survives when the English name or form is unchanged
  const before = await tx
    .select({ name: supplementIngredients.name, form: supplementIngredients.form, names: supplementIngredients.names, formNames: supplementIngredients.formNames })
    .from(supplementIngredients)
    .where(eq(supplementIngredients.supplementId, row.id))
  // a row is identified by name + form: a label can have two "Protein" rows with different forms
  const rowKey = (i: { name: string; form?: string | null }) => `${i.name}\u0000${i.form ?? ''}`
  const keptNames = new Map(before.map((i) => [rowKey(i), i.names]))
  const keptFormNames = new Map(before.map((i) => [rowKey(i), i.formNames]))
  await tx.delete(supplementIngredients).where(eq(supplementIngredients.supplementId, row.id))
  const ings = s.ingredients.map((i, position) => {
    const key = rowKey(i)
    return {
      ...i,
      names: mergeNames(i.names ?? {}, keptNames.get(key) ?? {}),
      formNames: mergeNames(i.formNames ?? {}, keptFormNames.get(key) ?? {}),
      supplementId: row.id,
      position,
    }
  })
  if (ings.length) await tx.insert(supplementIngredients).values(ings)
  // rebuild the key from the rows as they now are, including the translations preserved above
  await tx.update(supplements).set({ searchText: supplementSearchText(s.name, s.brand, names, ings) }).where(eq(supplements.id, row.id))
  return row.id
}

/** Upsert catalogue supplements by (source, source_id) and replace their ingredient rows. Rerunnable. */
export async function upsertSupplements(db: Db, list: NormalizedSupplement[], ownerId: string | null = null): Promise<string[]> {
  const ids: string[] = []
  for (const s of list) ids.push(await db.transaction((tx) => upsertOne(tx, s, ownerId)))
  return ids
}

export async function getSupplement(db: Db, userId: string, id: string): Promise<{ supplement: Supplement; ingredients: SupplementIngredient[] }> {
  if (!uuidOk(id)) throw notFound('supplement')
  const [s] = await db.select().from(supplements).where(and(eq(supplements.id, id), visibleTo(userId))).limit(1)
  if (!s) throw notFound('supplement')
  const ingredients = await db.select().from(supplementIngredients).where(eq(supplementIngredients.supplementId, id)).orderBy(asc(supplementIngredients.position))
  return { supplement: s, ingredients }
}

export function supplementDto(s: Supplement, ingredients: SupplementIngredient[]) {
  const { searchText: _s, ...rest } = s
  return { ...rest, ingredients: ingredients.map(({ supplementId: _id, ...i }) => i) }
}

export const supplementSearchSchema = z.object({
  q: z.string().trim().max(120).default(''),
  category: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).max(200).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
})

export async function searchSupplements(db: Db, userId: string, input: z.infer<typeof supplementSearchSchema>, locale?: string) {
  // "维生素d 2" / "vitamin d 3": a space between a vitamin letter and its series number (D2, B12,
  // K2) is a typo, not a second term ("2" alone matched the "2,000 IU" of vitamin D3). Join only
  // series numbers 1-12 at the end of a term (or before a conjunction); dosage queries such as
  // "维生素c 50 mg" or "vitamin b 50" keep their separate number and unit.
  const key = searchKey(input.q).replace(
    /(^|[\s和与及、])((?:维生素|維生素)\s*[bdk]|vitamin\s+[bdk]|[bdk])\s+(1[0-2]|[1-9])(?=\s*(?:$|[和与及、]))/g,
    '$1$2$3',
  )
  const where: SQL[] = [visibleTo(userId)]
  if (input.category) where.push(eq(supplements.category, input.category as Supplement['category']))
  const escapeLike = (w: string) => w.replace(/[\\%_]/g, (c) => '\\' + c)
  const like = (w: string) => sql`${supplements.searchText} like ${'%' + escapeLike(w) + '%'}`
  // An English alternative matches whole words: a "vitamin c" query must not hit "cholecalciferol",
  // while "plant protein" still finds "Plant-Based Protein Powder".
  const escapeRegex = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const word = (w: string) => sql`${supplements.searchText} ~ ${'\\m' + escapeRegex(w) + '\\M'}`
  const wordsIn = (w: string) => sql.join(w.split(' ').filter(Boolean).map(word), sql` and `)
  // a conjunction joins terms even when one contains Latin characters ("维生素d和镁"); 以及 is
  // one conjunction, not "以" plus "及"
  const words = key.split(' ').flatMap((w) => {
    const joined = w.replace(/以及/g, '和')
    return /[和与及、]/.test(joined) ? joined.split(/[和与及、]/).filter(Boolean) : [joined]
  })
  const groups = words.map((w) => {
    const alts = supplementEnglishFor(w, locale)
    return alts.length ? [w, ...alts] : [w]
  })
  if (key && groups.length) {
    // A vitamin letter/digit is a qualifier: 维生素c must not fuzzy-match 维生素d3 or a generic 维生素.
    // The search key has a space where the label had punctuation ("维生素 D3", "d-泛酸钙"), while a
    // typed query may not ("维生素d3"), so match the Han prefix and the letter with optional space.
    const qualifier = (term: string): { han: string; letter: string; digits: string } | null => {
      // a recognized trailing dosage form ("维生素c片", "d3片") keeps the vitamin qualifier it is
      // part of; a chemical name ("d泛酸钙") must not be discarded as a suffix
      const dose = '(?:咀嚼片|泡腾片|泡騰片|缓释片|緩釋片|肠溶片|腸溶片|分散片|含片|软胶囊|軟膠囊|硬胶囊|硬膠囊|胶囊|膠囊|口服液|滴剂|滴劑|颗粒|顆粒|糖浆|糖漿|软糖|軟糖|片|粒|丸|粉|液|散|贴|貼)?'
      const latin = new RegExp(`^([a-z])(\\d*)${dose}$`, 'iu').exec(term)
      if (latin) return { han: '', letter: latin[1].toLowerCase(), digits: latin[2] }
      const mixed = new RegExp(`^(\\p{Script=Han}+)([a-z])(\\d*)${dose}$`, 'iu').exec(term)
      return mixed ? { han: mixed[1], letter: mixed[2].toLowerCase(), digits: mixed[3] } : null
    }
    const qualifierSql = (q: { han: string; letter: string; digits: string }) => {
      // "d" finds "d3"; "d3" does not find "d30"; a letter must stand alone ("c" not in "cholecalciferol").
      // Stored product names may keep a space before the series number ("Vitamin D 3").
      const suffix = q.digits ? `\\s*${q.digits}(?![0-9])` : '[0-9]*'
      const start = q.han ? `${q.han}\\s*` : '(^|[^a-z0-9])'
      return sql`${supplements.searchText} ~ ${`${start}${q.letter}${suffix}([^a-z0-9]|$)`}`
    }
    const altSql = (a: string, source: ReturnType<typeof qualifier>) => {
      const parts = a.split(' ').filter(Boolean)
      const q = qualifier(parts.at(-1) ?? '')
      if (!q || q.han) return sql`(${wordsIn(a)})`
      // keep an explicit digit the person typed: 维生素d2 must look for d2, not any d (which would hit D3)
      const withSourceDigits = source && source.letter === q.letter && source.digits ? { ...q, digits: source.digits } : q
      const prefix = parts.slice(0, -1).map(word)
      return sql`(${sql.join([...prefix, qualifierSql(withSourceDigits)], sql` and `)})`
    }
    // every group must match; fuzzy only inside a non-qualifier group, so it cannot bypass a failed term
    const groupSql = (g: string[]) => {
      const q = qualifier(g[0])
      const exact = sql.join([q ? qualifierSql(q) : like(g[0]), ...g.slice(1).map((a) => altSql(a, q))], sql` or `)
      return q ? sql`(${exact})` : sql`(${exact} or word_similarity(${g[0]}, ${supplements.searchText}) >= 0.45)`
    }
    where.push(sql.join(groups.map(groupSql), sql` and `))
  } else if (key) {
    // a query made only of conjunction characters ("和") has no terms left
    where.push(sql`word_similarity(${key}, ${supplements.searchText}) >= 0.45`)
  }
  // Rank the query's English form too, so a Chinese search ranks like the English one.
  const primary = groups.map((g) => g[1] ?? g[0]).join(' ') || key
  const rows = await db
    .select()
    .from(supplements)
    .where(and(...where))
    .orderBy(key ? sql`greatest(word_similarity(${key}, ${supplements.searchText}), word_similarity(${primary}, ${supplements.searchText})) desc` : desc(supplements.updatedAt), asc(supplements.name))
    .limit(input.pageSize + 1)
    .offset((input.page - 1) * input.pageSize)
  const page = rows.slice(0, input.pageSize)
  const ings = page.length ? await db.select().from(supplementIngredients).where(inArray(supplementIngredients.supplementId, page.map((r) => r.id))) : []
  return {
    items: page.map((s) => supplementDto(s, ings.filter((i) => i.supplementId === s.id).sort((a, b) => a.position - b.position))),
    hasMore: rows.length > input.pageSize,
  }
}

export async function supplementByBarcode(db: Db, userId: string, raw: string) {
  const n = normalizeBarcode(raw)
  if (!n) throw new HttpError(400, 'invalid_barcode', 'Not a valid EAN/UPC code')
  const [s] = await db.select().from(supplements).where(and(inArray(supplements.barcode, allBarcodeKeys(n)), visibleTo(userId))).limit(1)
  if (!s) return null
  return getSupplement(db, userId, s.id)
}

const ingredientSchema = z.object({
  name: z.string().trim().min(1).max(160),
  amount: z.number().min(0).max(1_000_000).nullable(),
  unit: z.string().max(20).nullable(),
  form: z.string().max(160).nullish(),
  amountBasis: z.enum(['nutrient', 'compound', 'ingredient']),
  nutrientCode: z.string().max(40).nullish(),
  compoundId: z.string().max(60).nullish(),
  declaredElemental: z.object({ amount: z.number().min(0), unit: z.string().max(20) }).nullish(),
  notes: z.string().max(500).nullish(),
})

export const userSupplementSchema = z.object({
  brand: z.string().trim().max(120).nullish(),
  name: z.string().trim().min(1).max(200),
  category: z.enum(['creatine', 'protein', 'preworkout', 'electrolyte', 'vitamin', 'mineral', 'multivitamin', 'omega3', 'other']),
  form: z.enum(['powder', 'capsule', 'tablet', 'softgel', 'liquid', 'gummy', 'other']),
  servingQuantity: z.number().positive().max(1000),
  servingUnit: z.string().trim().min(1).max(20),
  servingWeightG: z.number().positive().max(1000).nullish(),
  servingsPerContainer: z.number().positive().max(10000).nullish(),
  barcode: z.string().max(20).nullish(),
  ingredients: z.array(ingredientSchema).max(80),
})

function fromUserInput(input: z.infer<typeof userSupplementSchema>, sourceId: string): NormalizedSupplement {
  let barcode: string | null = null
  if (input.barcode) {
    const n = normalizeBarcode(input.barcode)
    if (!n) throw new HttpError(400, 'invalid_barcode', 'Not a valid EAN/UPC code')
    barcode = n.canonical
  }
  return {
    source: 'user',
    sourceId,
    brand: input.brand ?? null,
    name: input.name,
    category: input.category,
    form: input.form,
    servingQuantity: input.servingQuantity,
    servingUnit: input.servingUnit,
    servingWeightG: input.servingWeightG ?? (input.servingUnit === 'g' ? input.servingQuantity : null),
    servingsPerContainer: input.servingsPerContainer ?? null,
    barcode,
    barcodeAliases: [],
    license: LICENSES.user.id,
    attribution: 'Entered by the user from the product label',
    sourceUrl: null,
    ingredients: input.ingredients.map((i) => normalizeIngredient(i)),
  }
}

export async function createUserSupplement(db: Db, user: User, input: z.infer<typeof userSupplementSchema>) {
  const [id] = await upsertSupplements(db, [fromUserInput(input, crypto.randomUUID())], user.id)
  return getSupplement(db, user.id, id)
}

async function ownSupplement(db: Db, userId: string, id: string) {
  const r = await getSupplement(db, userId, id)
  if (r.supplement.ownerId !== userId) throw new HttpError(403, 'forbidden', 'Catalogue supplements cannot be edited; add your own product instead')
  return r
}

export async function updateUserSupplement(db: Db, user: User, id: string, input: z.infer<typeof userSupplementSchema>) {
  const { supplement } = await ownSupplement(db, user.id, id)
  await upsertSupplements(db, [fromUserInput(input, supplement.sourceId)], user.id)
  return getSupplement(db, user.id, id)
}

export async function deleteUserSupplement(db: Db, user: User, id: string) {
  await ownSupplement(db, user.id, id)
  await db.delete(supplements).where(and(eq(supplements.id, id), eq(supplements.ownerId, user.id)))
}

// ---------------------------------------------------------------------- stack --

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
export const stackSchema = z.object({
  supplementId: z.uuid(),
  schedule: z.object({ times: z.array(time).max(6), days: z.array(z.number().int().min(0).max(6)).max(7), servings: z.number().positive().max(50) }).nullish(),
  favourite: z.boolean().default(false),
  countsTowardTotals: z.boolean().default(true),
  notes: z.string().max(500).nullish(),
})
export const stackUpdateSchema = stackSchema.omit({ supplementId: true }).partial().extend({ active: z.boolean().optional() })

export async function addToStack(db: Db, user: User, input: z.infer<typeof stackSchema>) {
  await getSupplement(db, user.id, input.supplementId)
  const values = {
    userId: user.id,
    supplementId: input.supplementId,
    schedule: input.schedule ?? null,
    favourite: input.favourite,
    countsTowardTotals: input.countsTowardTotals,
    notes: input.notes ?? null,
    active: true,
  }
  const [row] = await db
    .insert(userSupplements)
    .values(values)
    .onConflictDoUpdate({ target: [userSupplements.userId, userSupplements.supplementId], set: values })
    .returning()
  return row
}

async function ownStackItem(db: Db, userId: string, id: string) {
  if (!uuidOk(id)) throw notFound('stack item')
  const [r] = await db.select().from(userSupplements).where(and(eq(userSupplements.id, id), eq(userSupplements.userId, userId))).limit(1)
  if (!r) throw notFound('stack item')
  return r
}

export async function updateStack(db: Db, user: User, id: string, input: z.infer<typeof stackUpdateSchema>) {
  const cur = await ownStackItem(db, user.id, id)
  const [row] = await db
    .update(userSupplements)
    .set({
      schedule: input.schedule === undefined ? cur.schedule : input.schedule,
      favourite: input.favourite ?? cur.favourite,
      countsTowardTotals: input.countsTowardTotals ?? cur.countsTowardTotals,
      notes: input.notes === undefined ? cur.notes : input.notes,
      active: input.active ?? cur.active,
    })
    .where(eq(userSupplements.id, id))
    .returning()
  return row
}

export async function removeFromStack(db: Db, user: User, id: string) {
  await ownStackItem(db, user.id, id)
  await db.delete(userSupplements).where(and(eq(userSupplements.id, id), eq(userSupplements.userId, user.id)))
}

/** The stack with products, and for `date` which scheduled doses are due and which are taken. */
export async function listStack(db: Db, user: User, date: string) {
  const rows = await db
    .select({ item: userSupplements, supplement: supplements })
    .from(userSupplements)
    .innerJoin(supplements, eq(supplements.id, userSupplements.supplementId))
    .where(eq(userSupplements.userId, user.id))
    .orderBy(desc(userSupplements.favourite), asc(supplements.name))
  const ids = rows.map((r) => r.supplement.id)
  const ings = ids.length ? await db.select().from(supplementIngredients).where(inArray(supplementIngredients.supplementId, ids)) : []
  const intakes = await db.select().from(supplementIntakes).where(and(eq(supplementIntakes.userId, user.id), eq(supplementIntakes.date, date)))
  const weekday = new Date(`${date}T12:00:00Z`).getUTCDay()
  return rows.map(({ item, supplement }) => {
    const mine = intakes.filter((i) => i.supplementId === supplement.id)
    const sched = item.schedule
    const dueToday = !!sched && item.active && (sched.days.length === 0 || sched.days.includes(weekday))
    const doses = dueToday
      ? sched!.times.map((t) => ({ time: t, servings: sched!.servings, taken: mine.some((i) => i.scheduledTime === t) }))
      : []
    return {
      ...item,
      supplement: supplementDto(supplement, ings.filter((i) => i.supplementId === supplement.id).sort((a, b) => a.position - b.position)),
      today: { doses, intakeCount: mine.length },
    }
  })
}

// -------------------------------------------------------------------- intakes --

export const intakeSchema = z.object({
  supplementId: z.uuid(),
  servings: z.number().positive().max(50),
  date: z.iso.date(),
  takenAt: z.iso.datetime({ offset: true }).optional(),
  scheduledTime: time.nullish(),
  countsTowardTotals: z.boolean().optional(),
  notes: z.string().max(500).nullish(),
})

export function snapshotSupplement(s: Supplement, ings: SupplementIngredient[]): SupplementSnapshot {
  return {
    supplementId: s.id,
    brand: s.brand,
    name: s.name,
    // history keeps the translations as they were at logging time, like the source name
    names: s.names,
    category: s.category,
    servingQuantity: s.servingQuantity,
    servingUnit: s.servingUnit,
    servingWeightG: s.servingWeightG,
    barcode: s.barcode,
    source: s.source,
    license: s.license,
    ingredients: ings.map((i) => ({
      name: i.name,
      names: i.names,
      formNames: i.formNames,
      amount: i.amount,
      unit: i.unit,
      form: i.form,
      amountBasis: i.amountBasis,
      nutrientCode: i.nutrientCode,
      elementalAmount: i.elementalAmount,
      elementalSource: i.elementalSource,
    })),
  }
}

export async function logIntake(db: Db, user: User, input: z.infer<typeof intakeSchema>) {
  const { supplement, ingredients } = await getSupplement(db, user.id, input.supplementId)
  const [stack] = await db
    .select()
    .from(userSupplements)
    .where(and(eq(userSupplements.userId, user.id), eq(userSupplements.supplementId, supplement.id)))
    .limit(1)
  const counts = input.countsTowardTotals ?? stack?.countsTowardTotals ?? true
  if (input.scheduledTime) {
    const dup = await db
      .select({ id: supplementIntakes.id })
      .from(supplementIntakes)
      .where(and(eq(supplementIntakes.userId, user.id), eq(supplementIntakes.supplementId, supplement.id), eq(supplementIntakes.date, input.date), eq(supplementIntakes.scheduledTime, input.scheduledTime)))
      .limit(1)
    if (dup[0]) throw new HttpError(409, 'already_taken', 'This scheduled dose is already logged')
  }
  const snapshot = snapshotSupplement(supplement, ingredients)
  const contribution = supplementContribution(snapshot, input.servings)
  const [row] = await db
    .insert(supplementIntakes)
    .values({
      userId: user.id,
      supplementId: supplement.id,
      date: input.date,
      takenAt: input.takenAt ? new Date(input.takenAt) : new Date(),
      scheduledTime: input.scheduledTime ?? null,
      servings: input.servings,
      countsTowardTotals: counts,
      nutrients: contribution.nutrients,
      nutrientFlags: contribution.flags,
      snapshot,
      notes: input.notes ?? null,
    })
    .returning()
  return row
}

export async function deleteIntake(db: Db, user: User, id: string) {
  if (!uuidOk(id)) throw notFound('intake')
  const r = await db.delete(supplementIntakes).where(and(eq(supplementIntakes.id, id), eq(supplementIntakes.userId, user.id))).returning({ id: supplementIntakes.id })
  if (!r.length) throw notFound('intake')
}

export async function listIntakes(db: Db, user: User, from: string, to: string) {
  const rows = await db
    .select()
    .from(supplementIntakes)
    .where(and(eq(supplementIntakes.userId, user.id), gte(supplementIntakes.date, from), lte(supplementIntakes.date, to)))
    .orderBy(desc(supplementIntakes.takenAt))
  return rows.map(({ userId: _u, ...r }) => r)
}
