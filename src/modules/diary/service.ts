// Food diary: entries, meal subtotals, day totals, copying, favourites and saved meals.
//
// Every entry stores the snapshot it was logged from and its computed nutrients. Editing the
// amount recomputes from that snapshot, so a catalogue update (or a re-import) never changes
// what a past day shows.

import { and, asc, desc, eq, inArray, max, sql } from 'drizzle-orm'
import { z } from 'zod'
import { listMyServings, withMyServings } from '@/modules/foods/servings'
import { VOLUME_UNITS } from '@/lib/nutrients/units'
import type { Db } from '@/db'
import { dayNotes, diaryEntries, favouriteFoods, foods, recipes, savedMeals, supplementIntakes, users, type EntrySourceKind, type FoodSnapshot, type SavedMealItem } from '@/db/schema'
import { nutrientsFor, sumNutrients, type Serving } from '@/lib/nutrients/calc'
import { cleanNutrients, type NutrientMap } from '@/lib/nutrients/registry'
import { HttpError, notFound } from '@/server/http'
import { localName } from '@/i18n/locales'
import type { User } from '@/server/session'
import { foodDto, getFood } from '../foods/service'
import { tagsSchema } from '@/lib/tags'
import { aroundNow } from './days'
import { getOwnRecipe, snapshotFromRecipe } from '../recipes/service'
import { basisFromSnapshot, snapshotFromFood } from './snapshot'

export type DiaryEntry = typeof diaryEntries.$inferSelect

const isoDate = z.iso.date()
const unit = z.string().min(1).max(64) // "serving:u-<uuid>" for a portion of your own

const servingSchema = z.object({ id: z.string().max(40), label: z.string().max(80), quantity: z.number().positive(), unit: z.enum(['g', 'ml', 'serving']) })

/** A snapshot sent by the client, for products that may not be stored (commercial lookups). */
const clientSnapshot = z.object({
  name: z.string().trim().min(1).max(200),
  brand: z.string().max(120).nullish(),
  source: z.string().max(40),
  sourceId: z.string().max(80).nullish(),
  basisUnit: z.enum(['g', 'ml', 'serving']),
  nutrients: z.record(z.string(), z.number().min(0)),
  servings: z.array(servingSchema).max(20).default([]),
  defaultServingId: z.string().max(40).nullish(),
  license: z.string().max(80).nullish(),
  attribution: z.string().max(300).nullish(),
})

// Postgres keeps no NUL in a text
const anyText = (max: number) => z.string().max(max).refine((s) => !s.includes('\0'), 'Not a text')
const anyFlags = z.record(z.string(), z.enum(['trace', 'estimated', 'derived', 'calculated', 'partial'])).default({})
const anyNutrients = z.record(z.string(), z.number().max(1e12))

/**
 * Undo of a delete: how the entry was. Its own numbers count, not what the food says by now (an import
 * brings numbers of its own), and it goes back to its place, its time and its plan. The limits are wide:
 * whatever was in the diary must be able to return to it.
 */
const wasSchema = z.object({
  position: z.number().int().min(0).max(1_000_000),
  createdAt: z.iso.datetime({ offset: true }).refine((d) => { const y = new Date(d).getUTCFullYear(); return y >= 1970 && y < 2200 }, 'Not a time'),
  savedMealId: z.uuid().nullish(),
  name: anyText(2000).min(1),
  brand: anyText(2000).nullish(),
  note: anyText(5000).nullish(),
  nutrients: anyNutrients,
  nutrientFlags: anyFlags,
  equivalentQuantity: z.number().max(1e12).nullish(),
  equivalentUnit: z.enum(['g', 'ml']).nullish(),
  snapshot: z.object({
    source: anyText(40),
    sourceId: anyText(200).nullish(),
    name: anyText(2000).min(1),
    brand: anyText(2000).nullish(),
    basisUnit: z.enum(['g', 'ml', 'serving']),
    nutrients: anyNutrients,
    flags: anyFlags,
    density: z.number().positive().nullish(),
    servings: z.array(z.object({ id: anyText(200), label: anyText(2000), quantity: z.number().max(1e12), unit: z.enum(['g', 'ml', 'serving']) })).max(500).default([]),
    defaultServingId: z.string().nullish(),
    packageQuantity: z.object({ quantity: z.number(), unit: z.enum(['g', 'ml']) }).nullish(),
    license: z.string().nullish(),
    attribution: z.string().nullish(),
    capturedFrom: z.string().nullish(),
  }),
})

const customSchema = z.object({ name: z.string().trim().min(1).max(200), nutrients: z.record(z.string(), z.number().min(0).max(100000)) })

export const addEntrySchema = z.object({
  date: isoDate,
  mealSlot: z.string().min(1).max(32),
  amount: z.number().positive().max(100000),
  unit,
  sourceKind: z.enum(['search', 'barcode', 'recent', 'favourite', 'custom', 'recipe', 'ai_photo', 'copy', 'saved_meal', 'drink']).default('search'),
  foodId: z.uuid().nullish(),
  recipeId: z.uuid().nullish(),
  /** Quick entry: name + nutrients for the whole portion, logged as 1 serving. */
  custom: customSchema.nullish(),
  snapshot: clientSnapshot.nullish(),
  estimated: z.boolean().default(false),
  note: z.string().max(500).nullish(),
  aiAnalysisId: z.uuid().nullish(),
  was: wasSchema.nullish(),
})
export type AddEntryInput = z.infer<typeof addEntrySchema>

/** Drinks live in their own slot: always there, never one of the meals. */
export const DRINKS_SLOT = 'drinks'

/** How much of an entry is liquid, in ml: from a volume unit, or from the ml a serving stands for. */
export function volumeMl(e: { amount: number; unit: string; equivalentQuantity: number | null; equivalentUnit: string | null }): number {
  const f = (VOLUME_UNITS as Record<string, number>)[e.unit]
  if (f) return e.amount * f
  if (e.equivalentUnit === 'ml' && e.equivalentQuantity) return e.equivalentQuantity
  return 0
}

/** What counts toward the water goal: every drink except alcoholic ones (beer, wine, spirits). */
export function hydrationMl(e: Parameters<typeof volumeMl>[0] & { nutrients: NutrientMap }): number {
  return (e.nutrients.alcohol ?? 0) > 0 ? 0 : volumeMl(e)
}

/** Thicker than this (kcal per ml) is not a drink: oil, cream, syrup, a sauce measured in spoons. */
const DRINK_MAX_KCAL_PER_ML = 1.5

// Whole words, and German and English compounds by their end (Vollmilch, Orangensaft, Mineralwasser, soymilk)
const DRINK_WORD =
  "(?:beverages?|boissons?|bevand[ae]|bebidas?|juice|jus|succo|zumo|suco|sumo|nectar|nettare|spremuta|tea|infusion|infusao|tisane|tisana|coffee|cafe|caffe|espresso|expresso|flat white|latticello|ristretto|cappuccino|galao|latte(?: macchiato)?|caffelatte|cola|coke|limo|limeade|limonada|limonata|aranciata|horchata|batido|punch|punsch|gazosa|water|eau|acqua|agua|lait|babeurre|leche|leite|kakao|cacao|cocoa|sirops?|sciroppo|kombucha|energy|monster|red bull|rivella|sprite|fanta|pepsi|isotonic" +
  "|hot (?:chocolate|cocoa)(?: / cocoa)?|heisse? schokolade|chocolat chaud|cioccolata calda|chocolate caliente|chocolate quente" +
  "|sua (?:tuoi|dau nanh|khong duong|it duong)|nuoc (?:ep|ngot|loc|suoi|khoang|cam|dua|chanh|mia)|sinh to|ca phe|tra (?:sua|xanh|da|den|dao)" +
  "|[a-z-]*(?:drinks?|milch|milk|saft|safte|nektar|wasser|kaffee|getranke?|schorle|limonade|lemonade|smoothie|shake|soda|trinkjoghurt|sirup))"
const DRINK = new RegExp(`\\b${DRINK_WORD}\\b`)
const ENDS_AS_DRINK = new RegExp(`\\b${DRINK_WORD}$`)
// Chinese names end in what the thing is: 可乐 is a drink, 可乐鸡翅 are chicken wings
const DRINK_ZH = /(牛奶|[鲜鮮][奶乳]|豆[浆漿奶]|燕[麦麥]奶|奶茶|咖啡|果汁|[橙柠檸檬桃蕉葡萄莓]汁|汽水|可[乐樂]|[饮飲][料品]|[矿礦]泉水|[纯純]水|[开開]水|茶)$/
// Tea by its accents, still there: a Kräutertee, but no "poire égouttée" and no "carotte sautée"
const TEA = /(^|[\s,])(thé|tè|té|chá|trà|[a-zäöü-]*(?<!saut|egout|goutt|velout)tee)($|[\s,])/
// what it was made with or lies in is not what it is: porridge with milk, tuna in water, riz au lait
const MADE_WITH = /\s(with|mit|avec|con|com|in|im|en|au|aux|al|alla|a l|a la)\b.*$/
const MADE_WITH_ACCENTS = /\sà (l|la) .*$/
// eaten with a spoon or a fork, whatever else the name says
const EATEN = /\b(yog(h)?o?urts?|joghurt|yaourt|yogur|iogurte|cheese|fromage|quark|kefirquark|cereals?|oatmeal|porridge|soups?|soupes?|potage|zuppa|sopa|suppe|sauces?|pudding|puddings|dessert|ice cream|sorbet|bratensaft|creamer|bars?|meat|fish|potato(es)?|baking soda|water (chest?nuts?|convolvulus|cress|ice)|kondensmilch|condensed|evaporated)\b/
const VOLUME_LABEL = /\d\s*(ml|cl|dl|l|fl\.?\s*oz)\b/i

/**
 * Is this food a drink although the catalogue measures it in grams? Many scanned products and all
 * of the USDA's drinks are per 100 g. Told by the start of its name ("Ice Tea Peach", "Milk, whole",
 * "Orangensaft") or by a portion that is stated as a volume ("500 ml", "8 fl oz").
 */
export function looksLikeDrink(name: string, servingLabels: string): boolean {
  const written = name.toLowerCase().normalize('NFC').replace(/\([^)]*\)|（[^）]*）/g, ' ').replace(/[’']/g, ' ').replaceAll('ß', 'ss').replace(MADE_WITH_ACCENTS, '')
  const parts = written.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replaceAll('đ', 'd').replace(MADE_WITH, '').split(',').map((x) => x.trim())
  const what = parts[0]
  if (ENDS_AS_DRINK.test(what)) return !/\b(bratensaft|kondensmilch|condensed milk|evaporated milk)$/.test(what)
  if (what.replace(/[\s\d.]*(ml|cl|l)?$/, '').split(/\s+/).some((x) => DRINK_ZH.test(x))) return true
  if (parts.some((x) => EATEN.test(x))) return false
  // further on it has to be the thing itself ("Babyfood, juice, apple"), not a note ("canned, juice pack")
  return DRINK.test(what) || TEA.test(written.split(',')[0]) || parts.slice(1).some((x) => ENDS_AS_DRINK.test(x)) || VOLUME_LABEL.test(servingLabels)
}

type WaterEntry = Parameters<typeof hydrationMl>[0] & { mealSlot: string; name?: string | null; servingLabels?: string | null; snapshot?: { servings?: { label: string }[] } | null }

/**
 * What an entry adds to the water goal, wherever it was logged. In the Drinks section everything
 * without alcohol counts. In a meal, anything logged as a liquid counts the same way (the can of
 * energy drink scanned with lunch, the glass of milk at breakfast), and so does a drink the
 * catalogue only knows by weight (a gram of it taken as a millilitre). What is no drink at all
 * (oil, cream, syrup, milk chocolate) is left out by how much energy it packs.
 */
export function waterMl(e: WaterEntry): number {
  if ((e.nutrients.alcohol ?? 0) > 0) return 0
  let ml = volumeMl(e)
  if (ml <= 0) {
    const grams = e.equivalentUnit === 'g' && e.equivalentQuantity ? e.equivalentQuantity : e.unit === 'g' ? e.amount : e.unit === 'kg' ? e.amount * 1000 : 0
    const labels = e.servingLabels ?? (e.snapshot?.servings ?? []).map((s) => s.label).join(' ')
    if (grams > 0 && looksLikeDrink(e.name ?? '', labels)) ml = grams
  }
  if (ml <= 0) return 0
  if (e.mealSlot === DRINKS_SLOT) return ml
  return (e.nutrients.energy ?? 0) / ml > DRINK_MAX_KCAL_PER_ML ? 0 : ml
}

export function assertSlot(user: User, slot: string) {
  if (slot === DRINKS_SLOT) return
  if (!user.settings.mealSlots.some((s) => s.id === slot)) throw new HttpError(400, 'unknown_meal', `Unknown meal "${slot}"`)
}

/** The meal, or when it was removed from the settings the snacks, or without those the last one. */
export function keptSlot(user: Pick<User, 'settings'>, slot: string): string {
  const slots = user.settings.mealSlots
  if (slot === DRINKS_SLOT || !slots.length || slots.some((s) => s.id === slot)) return slot
  return (slots.find((s) => s.id === 'snacks') ?? slots[slots.length - 1]).id
}

/** The food or recipe of an entry that comes back, or null when it is gone by now. */
const stillThere = (load: Promise<unknown>, id: string) =>
  load.then(() => id, (e) => { if (e instanceof HttpError && e.status === 404) return null; throw e })

async function resolveSnapshot(db: Db, user: User, input: AddEntryInput): Promise<FoodSnapshot> {
  if (input.was) {
    const s = input.was.snapshot
    return {
      foodId: input.foodId ? await stillThere(getFood(db, user.id, input.foodId), input.foodId) : null,
      recipeId: input.recipeId ? await stillThere(getOwnRecipe(db, user.id, input.recipeId), input.recipeId) : null,
      source: s.source, sourceId: s.sourceId ?? null, name: s.name, brand: s.brand ?? null, basisUnit: s.basisUnit,
      nutrients: cleanNutrients(s.nutrients), flags: s.flags, density: s.density ?? null, servings: s.servings, defaultServingId: s.defaultServingId ?? null,
      packageQuantity: s.packageQuantity ?? null, license: s.license ?? null, attribution: s.attribution ?? null, capturedFrom: s.capturedFrom ?? null,
    }
  }
  if (input.foodId) {
    const food = await getFood(db, user.id, input.foodId)
    const snap = withMyServings(snapshotFromFood(food), await listMyServings(db, user.id, input.foodId))
    // the diary shows the food in the person's language when the source has that name
    const local = localName(food.names, user.locale)
    return local ? { ...snap, name: local } : snap
  }
  if (input.recipeId) {
    const r = await getOwnRecipe(db, user.id, input.recipeId)
    return snapshotFromRecipe(r.recipe, r.ingredients)
  }
  if (input.custom) {
    return {
      foodId: null, recipeId: null, source: 'custom', sourceId: null, name: input.custom.name, brand: null,
      basisUnit: 'serving', nutrients: cleanNutrients(input.custom.nutrients), flags: {}, density: null,
      servings: [{ id: 'entry', label: 'entry', quantity: 1, unit: 'serving' }], defaultServingId: 'entry',
      packageQuantity: null, license: null, attribution: null, capturedFrom: null,
    }
  }
  if (input.snapshot) {
    const s = input.snapshot
    return {
      foodId: null, recipeId: null, source: s.source, sourceId: s.sourceId ?? null, name: s.name, brand: s.brand ?? null,
      basisUnit: s.basisUnit, nutrients: cleanNutrients(s.nutrients), flags: {}, density: null, servings: s.servings,
      defaultServingId: s.defaultServingId ?? null, packageQuantity: null, license: s.license ?? null, attribution: s.attribution ?? null, capturedFrom: null,
    }
  }
  throw new HttpError(400, 'nothing_to_log', 'Provide foodId, recipeId, custom or snapshot')
}

export function computeEntry(snapshot: FoodSnapshot, amount: number, unitStr: string) {
  const r = nutrientsFor(basisFromSnapshot(snapshot), { amount, unit: unitStr })
  return { nutrients: r.nutrients, nutrientFlags: r.flags, equivalentQuantity: r.equivalent?.quantity ?? null, equivalentUnit: r.equivalent?.unit ?? null }
}

export async function nextPosition(db: Db, userId: string, date: string, slot: string) {
  const [r] = await db
    .select({ m: max(diaryEntries.position) })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), eq(diaryEntries.date, date), eq(diaryEntries.mealSlot, slot)))
  return (r?.m ?? -1) + 1
}

/** `at`: when it was logged on the phone, for an entry the offline outbox sends later. */
export async function addEntry(db: Db, user: User, input: AddEntryInput, at = new Date()): Promise<DiaryEntry> {
  const { was } = input
  // the day still shows a meal that is no longer in the settings, so an entry can also return to it
  if (!was) assertSlot(user, input.mealSlot)
  const snapshot = await resolveSnapshot(db, user, input)
  const computed = was
    ? { nutrients: cleanNutrients(was.nutrients), nutrientFlags: was.nutrientFlags, equivalentQuantity: was.equivalentQuantity ?? null, equivalentUnit: was.equivalentUnit ?? null }
    : computeEntry(snapshot, input.amount, input.unit)
  const [meal] = was?.savedMealId ? await db.select({ id: savedMeals.id }).from(savedMeals).where(and(eq(savedMeals.id, was.savedMealId), eq(savedMeals.userId, user.id))) : []
  const [row] = await db
    .insert(diaryEntries)
    .values({
      userId: user.id,
      date: input.date,
      mealSlot: input.mealSlot,
      position: was?.position ?? (await nextPosition(db, user.id, input.date, input.mealSlot)),
      savedMealId: meal?.id ?? null,
      foodId: snapshot.foodId,
      recipeId: snapshot.recipeId ?? null,
      sourceKind: input.sourceKind as EntrySourceKind,
      name: was?.name ?? snapshot.name,
      brand: was ? (was.brand ?? null) : snapshot.brand,
      amount: input.amount,
      unit: input.unit,
      ...computed,
      snapshot,
      estimated: input.estimated || (!was && input.sourceKind === 'ai_photo'),
      aiAnalysisId: input.aiAnalysisId ?? null,
      note: (was ? was.note : input.note) ?? null,
      createdAt: was ? new Date(was.createdAt) : at,
    })
    .returning()
  return row
}

async function ownEntry(db: Db, userId: string, id: string): Promise<DiaryEntry> {
  if (!z.uuid().safeParse(id).success) throw notFound('entry')
  const [e] = await db.select().from(diaryEntries).where(and(eq(diaryEntries.id, id), eq(diaryEntries.userId, userId))).limit(1)
  if (!e) throw notFound('entry')
  return e
}

export const updateEntrySchema = z.object({
  amount: z.number().positive().max(100000).optional(),
  unit: unit.optional(),
  mealSlot: z.string().min(1).max(32).optional(),
  date: isoDate.optional(),
  note: z.string().max(500).nullish(),
  estimated: z.boolean().optional(),
  /** a new name and numbers for one serving, for an entry typed by hand (#116) */
  custom: customSchema.optional(),
})

export async function updateEntry(db: Db, user: User, id: string, input: z.infer<typeof updateEntrySchema>): Promise<DiaryEntry> {
  const e = await ownEntry(db, user.id, id)
  if (input.mealSlot) assertSlot(user, input.mealSlot)
  const amount = input.amount ?? e.amount
  const u = input.unit ?? e.unit
  // the numbers of a catalogue food or a recipe are not the diary's to change
  if (input.custom && (e.foodId || e.recipeId || e.snapshot.basisUnit !== 'serving')) throw new HttpError(400, 'not_custom', 'Only an entry typed by hand can get other numbers')
  const snapshot = input.custom ? { ...e.snapshot, name: input.custom.name, nutrients: cleanNutrients(input.custom.nutrients), flags: {} } : e.snapshot
  const computed = input.amount !== undefined || input.unit !== undefined || input.custom ? { ...computeEntry(snapshot, amount, u), snapshot, name: input.custom?.name ?? e.name } : {}
  const [row] = await db
    .update(diaryEntries)
    .set({
      amount,
      unit: u,
      ...computed,
      mealSlot: input.mealSlot ?? e.mealSlot,
      date: input.date ?? e.date,
      note: input.note === undefined ? e.note : input.note,
      estimated: input.estimated ?? e.estimated,
      updatedAt: new Date(),
    })
    .where(and(eq(diaryEntries.id, id), eq(diaryEntries.userId, user.id)))
    .returning()
  return row
}

export async function deleteEntry(db: Db, userId: string, id: string) {
  await ownEntry(db, userId, id)
  await db.delete(diaryEntries).where(and(eq(diaryEntries.id, id), eq(diaryEntries.userId, userId)))
}

function cloneValues(e: DiaryEntry, date: string, slot: string, position: number, kind: EntrySourceKind, createdAt: Date) {
  // a copy is the person's own: undoing the import it came from must not take it along
  const { id: _i, createdAt: _c, updatedAt: _u, importId: _m, ...rest } = e
  return { ...rest, date, mealSlot: slot, position, sourceKind: kind, createdAt }
}

export async function duplicateEntry(db: Db, user: User, id: string, target: { date?: string; mealSlot?: string }, at = new Date()) {
  const e = await ownEntry(db, user.id, id)
  const date = target.date ?? e.date
  // once more where it already is: also at a meal that is no longer in the settings
  const slot = target.mealSlot ?? e.mealSlot
  if (target.mealSlot) assertSlot(user, slot)
  const [row] = await db.insert(diaryEntries).values(cloneValues(e, date, slot, await nextPosition(db, user.id, date, slot), 'copy', at)).returning()
  return row
}

export const copySchema = z.object({
  fromDate: isoDate,
  toDate: isoDate,
  /** omit to copy the whole day */
  fromMeal: z.string().max(32).optional(),
  toMeal: z.string().max(32).optional(),
  /** "Same as yesterday": only what is not there yet, so however often it arrives, it is there once */
  missing: z.boolean().optional(),
})

/** Copy a meal or repeat a whole day. Copies keep the original snapshots. */
export async function copyEntries(db: Db, user: User, input: z.infer<typeof copySchema>, at = new Date()): Promise<DiaryEntry[]> {
  const where = [eq(diaryEntries.userId, user.id), eq(diaryEntries.date, input.fromDate)]
  if (input.fromMeal) where.push(eq(diaryEntries.mealSlot, input.fromMeal))
  const src = await db.select().from(diaryEntries).where(and(...where)).orderBy(asc(diaryEntries.mealSlot), asc(diaryEntries.position))
  if (input.toMeal) assertSlot(user, input.toMeal)
  if (!input.missing) return insertCopies(db, user, src, input, at)
  // one at a time per person: two of the same copy at once would both find the meal empty
  return db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, user.id)).for('update')
    // two entries typed by hand can share a name ("Quick entry") and be different food: their energy tells them apart
    const same = (e: DiaryEntry, slot: string) => JSON.stringify([slot, e.foodId ?? e.recipeId ?? [e.name, e.nutrients.energy ?? null], e.amount, e.unit])
    const there = (await tx.select().from(diaryEntries).where(and(eq(diaryEntries.userId, user.id), eq(diaryEntries.date, input.toDate)))).map((e) => same(e, keptSlot(user, e.mealSlot)))
    const missing = src.filter((e) => {
      const i = there.indexOf(same(e, input.toMeal ?? keptSlot(user, e.mealSlot)))
      if (i >= 0) there.splice(i, 1)
      return i < 0
    })
    return insertCopies(tx, user, missing, input, at)
  })
}

async function insertCopies(db: Db, user: User, src: DiaryEntry[], input: z.infer<typeof copySchema>, at: Date) {
  const out: DiaryEntry[] = []
  for (const e of src) {
    const slot = input.toMeal ?? keptSlot(user, e.mealSlot)
    const [row] = await db.insert(diaryEntries).values(cloneValues(e, input.toDate, slot, await nextPosition(db, user.id, input.toDate, slot), 'copy', at)).returning()
    out.push(row)
  }
  return out
}

export function entryDto(e: DiaryEntry) {
  const { userId: _u, ...rest } = e
  return rest
}

/** One day: entries per meal with subtotals, food totals, supplement contributions and the combined total. */
export async function getDay(db: Db, user: User, date: string) {
  const entries = await db
    .select()
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, user.id), eq(diaryEntries.date, date)))
    .orderBy(asc(diaryEntries.position), asc(diaryEntries.createdAt))
  const intakes = await db.select().from(supplementIntakes).where(and(eq(supplementIntakes.userId, user.id), eq(supplementIntakes.date, date))).orderBy(asc(supplementIntakes.takenAt))
  const [note] = await db.select({ text: dayNotes.text }).from(dayNotes).where(and(eq(dayNotes.userId, user.id), eq(dayNotes.date, date)))

  const slots = [...user.settings.mealSlots]
  // entries in a slot that was since removed from settings still show up
  for (const e of entries) if (e.mealSlot !== DRINKS_SLOT && !slots.some((s) => s.id === e.mealSlot)) slots.push({ id: e.mealSlot, name: e.mealSlot })
  const drinkList = entries.filter((e) => e.mealSlot === DRINKS_SLOT)
  const meals = slots.map((s) => {
    const list = entries.filter((e) => e.mealSlot === s.id)
    return { id: s.id, name: s.name, ...(s.icon ? { icon: s.icon } : {}), entries: list.map(entryDto), subtotal: sumNutrients(list.map((e) => ({ nutrients: e.nutrients, flags: e.nutrientFlags }))) }
  })
  const counted = intakes.filter((i) => i.countsTowardTotals)
  const food = sumNutrients(entries.map((e) => ({ nutrients: e.nutrients, flags: e.nutrientFlags })))
  const supplements = sumNutrients(counted.map((i) => ({ nutrients: i.nutrients, flags: i.nutrientFlags })))
  // The combined total adds supplement nutrients on top of food; it does not mark food totals
  // as partial just because a supplement lacks, say, carbohydrate.
  const combined = { ...food, totals: { ...food.totals } }
  for (const [code, v] of Object.entries(supplements.totals)) {
    const k = code as keyof typeof combined.totals
    combined.totals[k] = (combined.totals[k] ?? 0) + (v as number)
  }

  // the same product logged as food and as a supplement on one day is probably double-counted
  const foodBarcodes = new Set<string>()
  const ids = entries.map((e) => e.foodId).filter(Boolean) as string[]
  if (ids.length) for (const r of await db.select({ b: foods.barcode }).from(foods).where(inArray(foods.id, ids))) if (r.b) foodBarcodes.add(r.b)
  const possibleDoubleCount = intakes.filter((i) => i.countsTowardTotals && i.snapshot.barcode && foodBarcodes.has(i.snapshot.barcode)).map((i) => i.id)

  return {
    date,
    meals,
    drinks: {
      entries: drinkList.map((e) => ({ ...entryDto(e), ml: Math.round(volumeMl(e)) })),
      // toward the water goal: everything here, and what was drunk with a meal (`mealMl` of it)
      ml: Math.round(entries.reduce((a, e) => a + waterMl(e), 0)),
      mealMl: Math.round(entries.filter((e) => e.mealSlot !== DRINKS_SLOT).reduce((a, e) => a + waterMl(e), 0)),
      subtotal: sumNutrients(drinkList.map((e) => ({ nutrients: e.nutrients, flags: e.nutrientFlags }))),
    },
    supplementIntakes: intakes.map(({ userId: _u, ...i }) => i),
    totals: { food, supplements, combined },
    possibleDoubleCount,
    note: note?.text ?? null,
  }
}

// --------------------------------------------------- recents and favourites --

/** Foods eaten lately, newest first, each with the portion last logged so it can be repeated in one tap. */
export async function recentFoods(db: Db, userId: string, limit = 20) {
  const last = (await db.execute(sql`
    select t.*, (select string_agg(distinct e.date::text, ',') from diary_entries e where e.user_id = ${userId} and e.food_id = t.food_id and ${aroundNow(sql`e.date`)}) as days from (
      select distinct on (food_id) food_id, amount, unit, meal_slot, created_at, extract(epoch from created_at) * 1000 as at_ms
      from diary_entries where user_id = ${userId} and food_id is not null
      order by food_id, created_at desc
    ) t order by created_at desc limit ${limit}`)) as unknown as { rows?: LastRow[] } | LastRow[]
  const recent = Array.isArray(last) ? last : (last.rows ?? [])
  const ids = recent.map((r) => r.food_id)
  if (!ids.length) return []
  const rows = await db.select().from(foods).where(inArray(foods.id, ids))
  const byId = new Map(rows.map((f) => [f.id, f]))
  return withUsableLast(db, userId, recent.flatMap((r) => {
    const f = byId.get(r.food_id)
    return f ? [{ ...foodDto(f), last: { amount: Number(r.amount), unit: r.unit, mealSlot: r.meal_slot }, lastAt: Math.round(Number(r.at_ms)), days: r.days?.split(',') ?? [] }] : []
  }))
}

/**
 * A portion in one's own serving ("my scoop") only means something with that serving, which is not
 * part of the catalogue food: it is added here. A serving deleted since can not be logged again, so
 * the food comes without a last portion.
 */
async function withUsableLast<F extends { id: string; servings: Serving[]; last?: { amount: number; unit: string } }>(db: Db, userId: string, list: F[]): Promise<F[]> {
  const mine = list.some((f) => f.last?.unit.startsWith('serving:u-')) ? await listMyServings(db, userId) : []
  return list.map((f) => {
    if (!f.last?.unit.startsWith('serving:')) return f
    const full = withMyServings(f, mine.filter((m) => m.foodId === f.id))
    return full.servings.some((s) => `serving:${s.id}` === f.last!.unit) ? full : { ...f, last: undefined }
  })
}

/** Adds the portion this person last logged to the foods they have eaten before, so a search hit can be repeated in one tap. */
export async function withLastPortion<F extends { id: string; servings: Serving[] }>(db: Db, userId: string, list: F[]): Promise<(F & { last?: { amount: number; unit: string; mealSlot: string } })[]> {
  if (!list.length) return list
  const rows = await db
    .selectDistinctOn([diaryEntries.foodId], { foodId: diaryEntries.foodId, amount: diaryEntries.amount, unit: diaryEntries.unit, mealSlot: diaryEntries.mealSlot })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.foodId, list.map((f) => f.id))))
    .orderBy(diaryEntries.foodId, desc(diaryEntries.createdAt))
  const byId = new Map(rows.map((r) => [r.foodId, { amount: Number(r.amount), unit: r.unit, mealSlot: r.mealSlot }]))
  return withUsableLast(db, userId, list.map((f) => (byId.has(f.id) ? { ...f, last: byId.get(f.id) } : f)))
}
/** How far back "Most often" counts. */
export const FREQUENT_DAYS = 90

/**
 * The foods logged most often in the last 90 days up to `today` (days planned ahead do not count
 * yet), at least twice, with how many times and the amount used last. With a meal, that meal only
 * (#61, idea by @Borgna02).
 */
export async function frequentFoods(db: Db, userId: string, opts: { today: string; meal?: string; limit?: number }) {
  const from = new Date(Date.parse(opts.today + 'T12:00:00Z') - FREQUENT_DAYS * 86_400_000).toISOString().slice(0, 10)
  const inMeal = opts.meal ? sql`and meal_slot = ${opts.meal}` : sql``
  const res = (await db.execute(sql`
    with counted as (
      select food_id, count(*)::int as times, max(created_at) as latest
      from diary_entries
      where user_id = ${userId} and food_id is not null and date >= ${from} and date <= ${opts.today} ${inMeal}
      group by food_id having count(*) >= 2
      order by times desc, latest desc limit ${opts.limit ?? 20}
    ), last as (
      select distinct on (food_id) food_id, amount, unit, meal_slot
      from diary_entries
      where user_id = ${userId} and food_id in (select food_id from counted) and date <= ${opts.today} ${inMeal}
      order by food_id, created_at desc
    )
    select c.food_id, c.times, l.amount, l.unit, l.meal_slot
    from counted c join last l using (food_id)
    order by c.times desc, c.latest desc`)) as unknown as { rows?: FrequentRow[] } | FrequentRow[]
  const top = Array.isArray(res) ? res : (res.rows ?? [])
  if (!top.length) return []
  const rows = await db.select().from(foods).where(inArray(foods.id, top.map((r) => r.food_id)))
  const byId = new Map(rows.map((f) => [f.id, f]))
  return withUsableLast(db, userId, top.flatMap((r) => {
    const f = byId.get(r.food_id)
    return f ? [{ ...foodDto(f), times: Number(r.times), last: { amount: Number(r.amount), unit: r.unit, mealSlot: r.meal_slot } }] : []
  }))
}
interface FrequentRow extends LastRow {
  times: number | string
}
interface LastRow {
  days?: string | null
  at_ms?: number | string
  food_id: string
  amount: number | string
  unit: string
  meal_slot: string
}

export async function setFavourite(db: Db, userId: string, foodId: string, on: boolean) {
  await getFood(db, userId, foodId)
  if (on) await db.insert(favouriteFoods).values({ userId, foodId }).onConflictDoNothing()
  else await db.delete(favouriteFoods).where(and(eq(favouriteFoods.userId, userId), eq(favouriteFoods.foodId, foodId)))
}

export async function listFavourites(db: Db, userId: string) {
  const rows = await db
    .select({ food: foods })
    .from(favouriteFoods)
    .innerJoin(foods, eq(foods.id, favouriteFoods.foodId))
    .where(eq(favouriteFoods.userId, userId))
    .orderBy(desc(favouriteFoods.createdAt))
  return withLastPortion(db, userId, rows.map((r) => foodDto(r.food)))
}

// ---------------------------------------------------------------- saved meals --

export const savedMealSchema = z.object({
  name: z.string().trim().min(1).max(80),
  /** Build from existing diary entries (e.g. "save this breakfast"). */
  entryIds: z.array(z.uuid()).min(1).max(40),
  tags: tagsSchema.optional(),
  /** the name is only a suggestion: a saved meal with the same foods and amounts is taken, whatever it is called */
  reuse: z.boolean().optional(),
})
export const savedMealPatchSchema = savedMealSchema.pick({ name: true, tags: true }).partial().refine((p) => p.name !== undefined || p.tags !== undefined, 'Nothing to change')

export async function createSavedMeal(db: Db, userId: string, input: z.infer<typeof savedMealSchema>) {
  const entries = await db.select().from(diaryEntries).where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.id, input.entryIds))).orderBy(diaryEntries.position, diaryEntries.createdAt)
  if (entries.length !== new Set(input.entryIds).size) throw notFound('entry')
  const items: SavedMealItem[] = entries.map((e) => ({ foodId: e.foodId, recipeId: e.recipeId, name: e.name, amount: e.amount, unit: e.unit, snapshot: e.snapshot }))
  // saved before with the same foods, amounts and numbers: that one, not a second copy. The numbers count: every
  // entry without a name is a "Quick entry", and a product corrected since is not the one saved back then
  const flat = (v: unknown): unknown => (Array.isArray(v) ? v.map(flat) : v && typeof v === 'object' ? Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, flat(x)]) : v)
  const what = (list: SavedMealItem[]) => list.map((i) => JSON.stringify([i.foodId, i.recipeId, i.name, i.amount, i.unit, flat(i.snapshot)])).sort().join()
  const mine = await db.select().from(savedMeals).where(eq(savedMeals.userId, userId)).orderBy(desc(savedMeals.createdAt))
  const same = input.tags ? [] : mine.filter((m) => (input.reuse || m.name === input.name) && what(m.items) === what(items))
  // logged from one of them: that one, so its line in the meal plan stays done
  const had = same.find((m) => entries.every((e) => e.savedMealId === m.id)) ?? same[0]
  const [row] = had
    ? [had]
    : await db.insert(savedMeals).values({ userId, name: input.name, items, tags: input.tags ?? [] }).returning()
  // the entries it was made from are that meal: planned on their own day, it shows as eaten
  await db.update(diaryEntries).set({ savedMealId: row.id }).where(and(eq(diaryEntries.userId, userId), inArray(diaryEntries.id, input.entryIds)))
  return row
}

export async function listSavedMeals(db: Db, userId: string) {
  const rows = await db.select().from(savedMeals).where(eq(savedMeals.userId, userId)).orderBy(desc(savedMeals.createdAt))
  return rows.map((m) => ({
    ...m,
    totals: sumNutrients(m.items.map((i) => ({ nutrients: nutrientsFor(basisFromSnapshot(i.snapshot), { amount: i.amount, unit: i.unit }).nutrients }))),
  }))
}

/** Rename or tag a saved meal. The row stays, so the meal plan and the diary entries keep their link. */
export async function updateSavedMeal(db: Db, userId: string, id: string, patch: z.infer<typeof savedMealPatchSchema>) {
  if (!z.uuid().safeParse(id).success) throw notFound('saved meal')
  const [row] = await db.update(savedMeals).set({ name: patch.name, tags: patch.tags }).where(and(eq(savedMeals.id, id), eq(savedMeals.userId, userId))).returning()
  if (!row) throw notFound('saved meal')
  return row
}

export async function deleteSavedMeal(db: Db, userId: string, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound('saved meal')
  const r = await db.delete(savedMeals).where(and(eq(savedMeals.id, id), eq(savedMeals.userId, userId))).returning({ id: savedMeals.id })
  if (!r.length) throw notFound('saved meal')
  // a deleted meal leaves the meal plan too
  const [u] = await db.select({ settings: users.settings }).from(users).where(eq(users.id, userId)).limit(1)
  const plan = u?.settings.mealPlan
  if (plan?.some((p) => p.mealId === id))
    await db.update(users).set({ settings: { ...u.settings, mealPlan: plan.filter((p) => p.mealId !== id) } }).where(eq(users.id, userId))
}

export async function logSavedMeal(db: Db, user: User, id: string, date: string, slot: string, at = new Date()) {
  assertSlot(user, slot)
  if (!z.uuid().safeParse(id).success) throw notFound('saved meal')
  const [m] = await db.select().from(savedMeals).where(and(eq(savedMeals.id, id), eq(savedMeals.userId, user.id))).limit(1)
  if (!m) throw notFound('saved meal')
  // all of the meal or none of it: a retry after a failure must not log half of it twice
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    const out: DiaryEntry[] = []
    // a food or recipe deleted since: the meal has its numbers, only the link is gone
    const ids = (k: 'foodId' | 'recipeId') => m.items.map((i) => i[k]).filter((x): x is string => !!x)
    const there = new Set([
      ...(ids('foodId').length ? await tx.select({ id: foods.id }).from(foods).where(inArray(foods.id, ids('foodId'))) : []),
      ...(ids('recipeId').length ? await tx.select({ id: recipes.id }).from(recipes).where(inArray(recipes.id, ids('recipeId'))) : []),
    ].map((x) => x.id))
    const link = (id?: string | null) => (id && there.has(id) ? id : null)
    for (const i of m.items) {
      const computed = computeEntry(i.snapshot, i.amount, i.unit)
      const [row] = await tx
        .insert(diaryEntries)
        .values({
          userId: user.id, date, mealSlot: slot, position: await nextPosition(tx, user.id, date, slot),
          foodId: link(i.foodId), recipeId: link(i.recipeId), savedMealId: m.id, sourceKind: 'saved_meal', name: i.name, brand: i.snapshot.brand,
          amount: i.amount, unit: i.unit, ...computed, snapshot: i.snapshot, createdAt: at,
        })
        .returning()
      out.push(row)
    }
    return out
  })
}

export const noteSchema = z.object({ text: z.string().trim().max(1000) })

/** One note per day; an empty one removes it. */
export async function setNote(db: Db, userId: string, date: string, text: string) {
  if (!text) {
    await db.delete(dayNotes).where(and(eq(dayNotes.userId, userId), eq(dayNotes.date, date)))
    return null
  }
  await db
    .insert(dayNotes)
    .values({ userId, date, text })
    .onConflictDoUpdate({ target: [dayNotes.userId, dayNotes.date], set: { text, updatedAt: sql`now()` } })
  return text
}
