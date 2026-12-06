// Supplements: catalogue (DSLD imports + users' own products), the user's stack with a
// schedule, and intake history. Intakes snapshot the label and store their nutrient
// contribution, computed only from declared or exactly calculated amounts.

import { z } from 'zod'
import type { Db } from '@/db'
import type { supplementIngredients, supplements, SupplementSnapshot } from '@/db/schema'
import { repos } from '@/db/store'
import { allBarcodeKeys, normalizeBarcode } from '@/lib/barcode'
import { HttpError, notFound } from '@/server/http'
import type { User } from '@/server/session'
import { searchKey } from '../foods/text'
import { LICENSES } from '../sources/licenses'
import type { NormalizedSupplement } from '../sources/dsld'
import { normalizeIngredient, supplementContribution } from './normalize'

export type Supplement = typeof supplements.$inferSelect
export type SupplementIngredient = typeof supplementIngredients.$inferSelect

const uuidOk = (id: string) => z.uuid().safeParse(id).success

// ------------------------------------------------------------------ catalogue --

/** Upsert catalogue supplements by (source, source_id) and replace their ingredient rows. Rerunnable. */
export async function upsertSupplements(db: Db, list: NormalizedSupplement[], ownerId: string | null = null): Promise<string[]> {
  const ids: string[] = []
  for (const s of list) {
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
      searchText: searchKey(s.name, s.brand),
      updatedAt: new Date(),
    }
    ids.push(await repos(db).supplements.upsert(values, s.ingredients))
  }
  return ids
}

export async function getSupplement(db: Db, userId: string, id: string): Promise<{ supplement: Supplement; ingredients: SupplementIngredient[] }> {
  if (!uuidOk(id)) throw notFound('supplement')
  const s = await repos(db).supplements.visible(userId, id)
  if (!s) throw notFound('supplement')
  const ingredients = await repos(db).supplements.ingredientsOf(id)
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

export async function searchSupplements(db: Db, userId: string, input: z.infer<typeof supplementSearchSchema>) {
  const key = searchKey(input.q)
  const rows = await repos(db).supplements.search(userId, key, input.category, input.page, input.pageSize)
  const page = rows.slice(0, input.pageSize)
  const ings = await repos(db).supplements.ingredientsOfMany(page.map((r) => r.id))
  return {
    items: page.map((s) => supplementDto(s, ings.filter((i) => i.supplementId === s.id).sort((a, b) => a.position - b.position))),
    hasMore: rows.length > input.pageSize,
  }
}

export async function supplementByBarcode(db: Db, userId: string, raw: string) {
  const n = normalizeBarcode(raw)
  if (!n) throw new HttpError(400, 'invalid_barcode', 'Not a valid EAN/UPC code')
  const s = await repos(db).supplements.byBarcode(userId, allBarcodeKeys(n))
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
  await repos(db).supplements.removeOwn(user.id, id)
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
  return repos(db).supplements.putStackItem(values)
}

async function ownStackItem(db: Db, userId: string, id: string) {
  if (!uuidOk(id)) throw notFound('stack item')
  const r = await repos(db).supplements.stackItem(userId, id)
  if (!r) throw notFound('stack item')
  return r
}

export async function updateStack(db: Db, user: User, id: string, input: z.infer<typeof stackUpdateSchema>) {
  const cur = await ownStackItem(db, user.id, id)
  return repos(db).supplements.updateStackItem(id, {
    schedule: input.schedule === undefined ? cur.schedule : input.schedule,
    favourite: input.favourite ?? cur.favourite,
    countsTowardTotals: input.countsTowardTotals ?? cur.countsTowardTotals,
    notes: input.notes === undefined ? cur.notes : input.notes,
    active: input.active ?? cur.active,
  })
}

export async function removeFromStack(db: Db, user: User, id: string) {
  await ownStackItem(db, user.id, id)
  await repos(db).supplements.removeStackItem(user.id, id)
}

/** The stack with products, and for `date` which scheduled doses are due and which are taken. */
export async function listStack(db: Db, user: User, date: string) {
  const rows = await repos(db).supplements.stack(user.id)
  const ings = await repos(db).supplements.ingredientsOfMany(rows.map((r) => r.supplement.id))
  const intakes = await repos(db).supplements.dayIntakes(user.id, date)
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
    category: s.category,
    servingQuantity: s.servingQuantity,
    servingUnit: s.servingUnit,
    servingWeightG: s.servingWeightG,
    barcode: s.barcode,
    source: s.source,
    license: s.license,
    ingredients: ings.map((i) => ({
      name: i.name,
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
  const stack = await repos(db).supplements.stackItemFor(user.id, supplement.id)
  const counts = input.countsTowardTotals ?? stack?.countsTowardTotals ?? true
  if (input.scheduledTime) {
    if (await repos(db).supplements.doseTaken(user.id, supplement.id, input.date, input.scheduledTime)) throw new HttpError(409, 'already_taken', 'This scheduled dose is already logged')
  }
  const snapshot = snapshotSupplement(supplement, ingredients)
  const contribution = supplementContribution(snapshot, input.servings)
  return repos(db).supplements.addIntake({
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
}

export async function deleteIntake(db: Db, user: User, id: string) {
  if (!uuidOk(id)) throw notFound('intake')
  if (!(await repos(db).supplements.removeIntake(user.id, id))) throw notFound('intake')
}

export async function listIntakes(db: Db, user: User, from: string, to: string) {
  const rows = await repos(db).supplements.intakesBetween(user.id, from, to)
  return rows.map(({ userId: _u, ...r }) => r)
}
