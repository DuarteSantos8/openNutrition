// Logging and editing tools (permission nutrition:write; save_custom_food needs catalogue:write).
//
// Retries and repeats are told apart: the same request_id is the same change (answered again,
// never saved twice, even when two arrive at once); without one, a repeat is saved, because eating
// the same food twice is real, and the answer lists similar entries from the last ten minutes so
// the assistant can mention a possible double. dry_run shows what would be saved and saves nothing.
import { createHash } from 'node:crypto'
import { and, eq, gt, inArray, not, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { diaryEntries, foods } from '@/db/schema'
import { upsertWeight } from '@/modules/analytics/service'
import {
  addEntries,
  copyEntries,
  copyEntryIds,
  DRINKS_SLOT,
  createSavedMeal,
  logSavedMeal,
  setNote,
  updateEntry,
  updateSavedMeal,
  type AddEntryInput,
  type DiaryEntry,
} from '@/modules/diary/service'
import { offCountryTag } from '@/lib/offCountry'
import { contributeFood, contributionSchema, lookupBarcode, searchExternal, updateContribution } from '@/modules/foods/service'
import { config } from '@/server/config'
import { HttpError, limit, notFound } from '@/server/http'
import { runOnce } from '@/server/idempotency'
import { LIMITS } from '@/server/ratelimit'
import type { ToolCtx } from '../context'
import { dateInput, resolveDate } from '../dates'
import { MAIN_CODES, NUTRIENT_FIELDS, fieldName, formatNutrients } from '../format'
import { logSafe } from '../log'
import { ToolError } from '../result'
import { defineTool, type ToolAnnotations } from '../tool'
import { dayView, INVALID_BARCODE } from './read'
import { entryOut, foodOut, idInput, idsInput } from './shape'

const WRITE: ToolAnnotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
/** changes that land in the same state when repeated (rename, set a note, set a weight) */
const SET: ToolAnnotations = { ...WRITE, idempotentHint: true }

export const requestId = z
  .string()
  .trim()
  .min(8)
  .max(100)
  .optional()
  .describe('A unique id you make up for this change (e.g. a UUID). Send the same one again only when retrying after an error or timeout: it is then not saved twice.')
const dryRun = z.boolean().optional().describe('true: show what would be saved, save nothing')
const mealInput = z.string().trim().min(1).max(32).describe('Meal slot id from get_day meal_slots, e.g. breakfast, lunch, dinner, snacks, drinks')
const noteInput = z.string().max(500).optional()

/** The main nutrients as named, optional inputs (null where an edit may clear a value). */
function nutrientFields<T extends z.ZodTypeAny>(make: () => T) {
  return Object.fromEntries(MAIN_CODES.map((c) => [fieldName(c), make().describe(c === 'energy' ? 'kcal' : `in ${fieldName(c).split('_').pop()}`)])) as Record<string, T>
}
const otherInput = z.record(z.string(), z.number().min(0).max(100000)).optional().describe('Further nutrients by field name, e.g. { "iron_mg": 3.1, "vitamin_c_mg": 40 }')

/** Named fields (energy_kcal ...) to registry codes; a name that is not a nutrient is refused. */
function toCodes(input: Record<string, unknown>, other?: Record<string, number | null>): Record<string, number | null> {
  const out: Record<string, number | null> = {}
  for (const c of MAIN_CODES) {
    const v = input[fieldName(c)]
    if (v !== undefined) out[c] = v as number | null
  }
  const unknown: string[] = []
  for (const [k, v] of Object.entries(other ?? {})) {
    // own names only: toString, constructor and the like are not nutrients
    const code = Object.hasOwn(NUTRIENT_FIELDS, k) ? NUTRIENT_FIELDS[k] : undefined
    if (code) out[code] = v
    else unknown.push(k)
  }
  if (unknown.length) throw new ToolError('invalid_nutrient', `Unknown nutrient field(s): ${unknown.join(', ')}. Use names like iron_mg, calcium_mg, vitamin_c_mg (code_unit).`)
  return out
}

/** Unknown meal: say which meals this person has. */
async function withMeals<T>(ctx: ToolCtx, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn()
  } catch (e) {
    if (e instanceof HttpError && e.code === 'unknown_meal') throw new ToolError('unknown_meal', `${e.message}. This person's meals: ${[...ctx.user.settings.mealSlots.map((s) => s.id), 'drinks'].join(', ')}`)
    throw e
  }
}

class Preview extends Error {
  constructor(public rows: DiaryEntry[]) {
    super('preview')
  }
}
/** Run a write inside a transaction that is always rolled back: what would be saved. */
async function preview(db: Db, fn: (tx: Db) => Promise<DiaryEntry[]>): Promise<DiaryEntry[]> {
  try {
    await db.transaction(async (tx) => {
      throw new Preview(await fn(tx as unknown as Db))
    })
  } catch (e) {
    if (e instanceof Preview) return e.rows
    throw e
  }
  return []
}

/** The same JSON for the same input, whatever the key order (for request_id fingerprints). */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`
  return JSON.stringify(v ?? null)
}

/**
 * The same request_id is the same change: run once, answer again with the stored result. The
 * request_id is bound to what was asked: the same id with different input is refused, so a
 * reused id can never make a new change look saved when it was not.
 *
 * With a request_id, `fn` runs in a transaction (its ctx's db) that also stores the answer: the
 * change is never saved without the answer a retry gets back. `fn` must use the ctx it is given.
 */
export async function once(ctx: ToolCtx, tool: string, input: Record<string, unknown>, fn: (ctx: ToolCtx) => Promise<Record<string, unknown>>) {
  const id = input.request_id as string | undefined
  if (!id) return fn(ctx)
  const { request_id: _r, dry_run: _d, ...rest } = input
  const fingerprint = createHash('sha256').update(stable(rest)).digest('hex')
  const r = await runOnce(ctx.db, ctx.user.id, `mcp:${tool}:${id}`, async (tx) => ({ status: 200, body: { ...(await fn({ ...ctx, db: tx })), __fingerprint: fingerprint } }), { atomic: true })
  const { __fingerprint: stored, ...body } = r.body as Record<string, unknown>
  if (r.replayed && stored !== fingerprint) throw new ToolError('request_id_reused', 'This request_id was already used for a different change. Use a new request_id for a new change.')
  return r.replayed ? { ...body, replayed: true } : body
}

/**
 * A read that may fail without undoing the change it describes: in a savepoint of the change's
 * transaction (or a transaction of its own), so a failed query leaves that transaction usable.
 * Savepoints of one transaction nest: await one before starting the next.
 */
function apart<T>(ctx: ToolCtx, read: (ctx: ToolCtx) => Promise<T>): Promise<T> {
  return ctx.db.transaction((sp) => read({ ...ctx, db: sp as unknown as Db }))
}

/**
 * The day after a change, or nothing when that summary cannot be made: the change itself is
 * saved by then, and its answer must still go out (and be kept for retries).
 */
export async function dayAfterSafe(ctx: ToolCtx, date: string) {
  try {
    return { day: await apart(ctx, (c) => dayAfter(c, date)) }
  } catch (e) {
    console.error('mcp day summary:', logSafe(e))
    return { day_note: 'Saved. The day totals could not be read just now; call get_day for them.' }
  }
}

/** The day after a change: totals, what is partial, the day's targets. */
export async function dayAfter(ctx: ToolCtx, date: string) {
  const v = (await dayView(ctx, date)).view
  return { date: v.date, entry_count: v.entry_count, totals: v.totals, partial: v.partial, ...(v.unknown ? { unknown: v.unknown } : {}), ...(v.missing ? { missing: v.missing } : {}), targets: v.targets, ...(v.remaining ? { remaining: v.remaining } : {}), ...(v.supplements_included ? { supplements_included: true, totals_food_only: v.totals_food_only, completeness_note: v.completeness_note } : {}) }
}

/** Entries with the same name in the same meal and day from the last ten minutes, except these. */
async function similarRecent(ctx: ToolCtx, created: DiaryEntry[]) {
  if (!created.length) return []
  const first = created[0]
  const names = [...new Set(created.map((e) => e.name.toLowerCase()))]
  const rows = await ctx.db
    .select()
    .from(diaryEntries)
    .where(
      and(
        eq(diaryEntries.userId, ctx.user.id),
        eq(diaryEntries.date, first.date),
        eq(diaryEntries.mealSlot, first.mealSlot),
        gt(diaryEntries.createdAt, new Date(Date.now() - 10 * 60_000)),
        not(inArray(diaryEntries.id, created.map((e) => e.id))),
        inArray(sql`lower(${diaryEntries.name})`, names),
      ),
    )
  return rows.map((e) => entryOut(e))
}

async function logged(ctx: ToolCtx, rows: DiaryEntry[], dry: boolean | undefined) {
  if (dry) return { saved: false, dry_run: true, entries: rows.map((e) => entryOut(e)) }
  const similar = await apart(ctx, (c) => similarRecent(c, rows)).catch((e) => {
    console.error('mcp similar entries:', logSafe(e))
    return []
  })
  return {
    saved: true,
    entries: rows.map((e) => entryOut(e)),
    ...(await dayAfterSafe(ctx, rows[0]?.date ?? resolveDate(undefined, ctx))),
    ...(similar.length ? { similar_recent_entries: similar, similar_note: 'Similar entries were logged in the last ten minutes. If this was not eaten twice, offer to delete one.' } : {}),
  }
}

const item = z
  .object({
    food_id: z.string().max(100).optional().describe('From search_foods, lookup_barcode or list_my_foods'),
    recipe_id: z.string().max(100).optional().describe('From list_recipes'),
    amount: z.number().positive().max(100000),
    unit: z.string().trim().min(1).max(64).describe('One of the food\'s units: g, ml, serving, serving:<id>, ...'),
  })
  .refine((i) => !!i.food_id !== !!i.recipe_id, 'Give food_id or recipe_id')

export const logFoodsTool = defineTool({
  name: 'log_foods',
  title: 'Log foods',
  description:
    'Log one or more catalogue foods or recipes (by id, with amount and unit) into one meal of one day, all at once or not at all. Use search_foods or list_my_foods first to get ids and units. Answers with the new entries and the day\'s new totals.',
  scope: 'nutrition:write',
  annotations: WRITE,
  input: z.object({ date: dateInput.optional(), meal: mealInput, items: z.array(item).min(1).max(20), note: noteInput, request_id: requestId, dry_run: dryRun }),
  run: async (ctx, input) => {
    const date = resolveDate(input.date, ctx)
    const inputs: AddEntryInput[] = input.items.map((i) => ({
      date,
      mealSlot: input.meal,
      foodId: i.food_id,
      recipeId: i.recipe_id,
      amount: i.amount,
      unit: i.unit,
      sourceKind: i.recipe_id ? 'recipe' : 'search',
      estimated: false,
      note: input.note,
    }))
    return withMeals(ctx, () =>
      input.dry_run ? preview(ctx.db, (tx) => addEntries(tx, ctx.user, inputs)).then((r) => logged(ctx, r, true)) : once(ctx, 'log_foods', input, async (c) => logged(c, await addEntries(c.db, c.user, inputs), false)),
    )
  },
})

export const logQuickTool = defineTool({
  name: 'log_quick_entry',
  title: 'Log a quick entry',
  description:
    'Log a meal by its values only, without a catalogue food: a restaurant dish, a meal estimated from a photo, "about 650 kcal and 45 g protein". Give only the values that are known; leave the rest out (unknown is not zero). Marked as estimated unless estimated: false.',
  scope: 'nutrition:write',
  annotations: WRITE,
  input: z.object({
    date: dateInput.optional(),
    meal: mealInput,
    name: z.string().trim().min(1).max(200),
    ...nutrientFields(() => z.number().min(0).max(100000).optional()),
    other: otherInput,
    estimated: z.boolean().optional().describe('Default true'),
    note: noteInput,
    request_id: requestId,
    dry_run: dryRun,
  }),
  run: async (ctx, input) => {
    const date = resolveDate(input.date as string | undefined, ctx)
    const nutrients = toCodes(input, input.other as Record<string, number> | undefined) as Record<string, number>
    if (!Object.keys(nutrients).length) throw new ToolError('no_values', 'Give at least one value, e.g. energy_kcal')
    const entry: AddEntryInput = { date, mealSlot: input.meal as string, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: input.estimated !== false, note: input.note as string | undefined, custom: { name: input.name as string, nutrients } }
    return withMeals(ctx, () =>
      input.dry_run
        ? preview(ctx.db, (tx) => addEntries(tx, ctx.user, [entry])).then((r) => logged(ctx, r, true))
        : once(ctx, 'log_quick_entry', input, async (c) => logged(c, await addEntries(c.db, c.user, [entry]), false)),
    )
  },
})

export const logSavedMealTool = defineTool({
  name: 'log_saved_meal',
  title: 'Log a saved meal',
  description: 'Log one of the person\'s saved meals (list_saved_meals) into a meal of a day; portion scales every item (0.5 = half, 1.5 = one and a half).',
  scope: 'nutrition:write',
  annotations: WRITE,
  input: z.object({ id: idInput('saved meal'), date: dateInput.optional(), meal: mealInput, portion: z.number().positive().max(20).optional(), request_id: requestId, dry_run: dryRun }),
  run: async (ctx, input) => {
    const date = resolveDate(input.date, ctx)
    const go = (db: Db) => logSavedMeal(db, ctx.user, input.id, date, input.meal, { portion: input.portion })
    return withMeals(ctx, () => (input.dry_run ? preview(ctx.db, go).then((r) => logged(ctx, r, true)) : once(ctx, 'log_saved_meal', input, async (c) => logged(c, await go(c.db), false))))
  },
})

async function ownEntry(ctx: ToolCtx, id: string): Promise<DiaryEntry> {
  if (!z.uuid().safeParse(id).success) throw notFound('entry')
  const [e] = await ctx.db.select().from(diaryEntries).where(and(eq(diaryEntries.id, id), eq(diaryEntries.userId, ctx.user.id))).limit(1)
  if (!e) throw notFound('entry')
  return e
}

export const updateEntryTool = defineTool({
  name: 'update_diary_entry',
  title: 'Change a diary entry',
  description:
    'Change a logged entry: amount or unit, portion_factor ("I only ate half" = 0.5), meal, day, note, estimated. For a quick entry also its name and values, given as totals for the whole entry (null makes a value unknown). Answers with the entry before and after.',
  scope: 'nutrition:write',
  // portion_factor is relative: repeating it is not the same change, so retries use request_id
  annotations: WRITE,
  input: z.object({
    id: idInput('entry'),
    request_id: requestId,
    amount: z.number().positive().max(100000).optional(),
    unit: z.string().trim().min(1).max(64).optional(),
    portion_factor: z.number().positive().max(20).optional().describe('Multiplies the current amount'),
    meal: mealInput.optional(),
    date: dateInput.optional(),
    note: z.string().max(500).nullable().optional().describe('null removes the note'),
    estimated: z.boolean().optional(),
    name: z.string().trim().min(1).max(200).optional().describe('Quick entries only'),
    ...nutrientFields(() => z.number().min(0).max(100000).nullable().optional()),
    other: z.record(z.string(), z.number().min(0).max(100000).nullable()).optional().describe('Further nutrients by field name; null makes one unknown again'),
  }),
  run: async (ctx, input) => once(ctx, 'update_diary_entry', input, async (c) => {
    const before = await ownEntry(c, input.id as string)
    if (input.amount !== undefined && input.portion_factor !== undefined) throw new ToolError('invalid_input', 'Give amount or portion_factor, not both')
    const amount = (input.amount as number | undefined) ?? (input.portion_factor ? before.amount * (input.portion_factor as number) : undefined)
    const values = toCodes(input, input.other as Record<string, number | null> | undefined)
    const changesQuick = Object.keys(values).length > 0 || input.name !== undefined
    // quick values are totals of the entry as it will be; the snapshot keeps one portion
    const per = amount ?? before.amount
    const quick = changesQuick ? { name: input.name as string | undefined, nutrients: Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v === null ? null : v / per])) } : undefined
    const after = await withMeals(c, () =>
      updateEntry(c.db, c.user, before.id, {
        amount,
        unit: input.unit as string | undefined,
        mealSlot: input.meal as string | undefined,
        date: input.date !== undefined ? resolveDate(input.date as string, c) : undefined,
        note: input.note as string | null | undefined,
        estimated: input.estimated as boolean | undefined,
        quick,
      }),
    )
    return { saved: true, before: entryOut(before), entry: entryOut(after), ...(await dayAfterSafe(c, after.date)) }
  }),
})

export const copyTool = defineTool({
  name: 'copy_diary_entries',
  title: 'Copy entries',
  description: 'Copy chosen entries (entry_ids; one id = log it again) or a whole day or meal (from_date, from_meal) to a day and, optionally, another meal. Copies keep their values.',
  scope: 'nutrition:write',
  annotations: WRITE,
  input: z.object({
    entry_ids: idsInput('entry', 40).optional(),
    from_date: dateInput.optional(),
    from_meal: mealInput.optional(),
    to_date: dateInput,
    to_meal: mealInput.optional(),
    request_id: requestId,
  }),
  run: async (ctx, input) => {
    if (!!input.entry_ids === !!input.from_date) throw new ToolError('invalid_input', 'Give entry_ids or from_date')
    const to = resolveDate(input.to_date, ctx)
    return withMeals(ctx, () =>
      once(ctx, 'copy_diary_entries', input, async (c) => {
        if (input.entry_ids && !input.entry_ids.every((id) => z.uuid().safeParse(id).success)) throw notFound('entry')
        // an entry whose meal was removed from the settings is skipped by the copy unless to_meal is given
        const slots = c.user.settings.mealSlots.map((m) => m.id)
        const meals = [...slots, DRINKS_SLOT].join(', ')
        const orphaned = (found: { id: string; mealSlot: string }[]) => found.filter((e) => e.mealSlot !== DRINKS_SLOT && !slots.includes(e.mealSlot)).map((e) => e.id)
        if (input.entry_ids) {
          // chosen entries: say so instead of copying fewer than were asked for
          const orphans = input.to_meal ? [] : orphaned(await c.db.select({ id: diaryEntries.id, mealSlot: diaryEntries.mealSlot }).from(diaryEntries).where(and(inArray(diaryEntries.id, input.entry_ids), eq(diaryEntries.userId, c.user.id))))
          if (orphans.length) throw new ToolError('unknown_meal', `Entries ${orphans.join(', ')} are in a meal that no longer exists; give to_meal (${meals})`)
          const rows = await copyEntryIds(c.db, c.user, { ids: input.entry_ids, toDate: to, toMeal: input.to_meal })
          return rows.length ? logged(c, rows, false) : { saved: false, entries: [], note: 'Nothing to copy' }
        }
        const fromDate = resolveDate(input.from_date, c)
        const source = and(eq(diaryEntries.userId, c.user.id), eq(diaryEntries.date, fromDate), input.from_meal ? eq(diaryEntries.mealSlot, input.from_meal) : undefined)
        const skipped = input.to_meal ? 0 : orphaned(await c.db.select({ id: diaryEntries.id, mealSlot: diaryEntries.mealSlot }).from(diaryEntries).where(source)).length
        const rows = await copyEntries(c.db, c.user, { fromDate, toDate: to, fromMeal: input.from_meal, toMeal: input.to_meal })
        // a day or meal: the entries that can be copied are, and the answer says what was left out
        if (!rows.length && skipped) throw new ToolError('unknown_meal', `Every entry there is in a meal that no longer exists; give to_meal (${meals})`)
        if (!rows.length) return { saved: false, entries: [], note: 'Nothing to copy' }
        return { ...(await logged(c, rows, false)), ...(skipped ? { skipped, skipped_note: `Not copied: ${skipped} of the entries, because their meal no longer exists. Copy those with entry_ids and to_meal (${meals}).` } : {}) }
      }),
    )
  },
})

const mealOut = (m: { id: string; name: string; items: unknown[] }) => ({ id: m.id, name: m.name, item_count: m.items.length })

export const saveMealTool = defineTool({
  name: 'save_meal',
  title: 'Save a meal',
  description: 'Save logged entries as a meal to log again later ("save this breakfast"). Get the entry ids from get_day.',
  scope: 'nutrition:write',
  annotations: WRITE,
  input: z.object({ name: z.string().trim().min(1).max(80), entry_ids: idsInput('entry', 40), request_id: requestId }),
  run: async (ctx, input) =>
    once(ctx, 'save_meal', input, async (c) => {
      if (!input.entry_ids.every((id) => z.uuid().safeParse(id).success)) throw notFound('entry')
      return { saved: true, meal: mealOut(await createSavedMeal(c.db, c.user.id, { name: input.name, entryIds: input.entry_ids })) }
    }),
})

export const updateSavedMealTool = defineTool({
  name: 'update_saved_meal',
  title: 'Change a saved meal',
  description: 'Rename a saved meal, or fill it again from logged entries (entry_ids replace its items).',
  scope: 'nutrition:write',
  annotations: SET,
  input: z.object({ id: idInput('saved meal'), name: z.string().trim().min(1).max(80).optional(), entry_ids: idsInput('entry', 40).optional() }),
  run: async (ctx, input) => {
    if (input.entry_ids && !input.entry_ids.every((id) => z.uuid().safeParse(id).success)) throw notFound('entry')
    if (!input.name && !input.entry_ids) throw new ToolError('invalid_input', 'Give name or entry_ids')
    return { saved: true, meal: mealOut(await updateSavedMeal(ctx.db, ctx.user.id, input.id, { name: input.name, entryIds: input.entry_ids })) }
  },
})

export const dayNoteTool = defineTool({
  name: 'set_day_note',
  title: 'Day note',
  description: 'Write the note of a day (replaces the old one); an empty text removes it.',
  scope: 'nutrition:write',
  annotations: SET,
  input: z.object({ date: dateInput.optional(), text: z.string().max(1000) }),
  run: async (ctx, input) => {
    const date = resolveDate(input.date, ctx)
    const text = input.text.trim()
    await setNote(ctx.db, ctx.user.id, date, text)
    return { saved: true, date, note: text || null }
  },
})

export const weightTool = defineTool({
  name: 'log_body_weight',
  title: 'Log a weigh-in',
  description: 'Record body weight in kg for a day (one per day; a second one that day replaces it).',
  scope: 'nutrition:write',
  annotations: SET,
  input: z.object({ date: dateInput.optional(), weight_kg: z.number().min(20).max(400), note: z.string().max(200).optional() }),
  run: async (ctx, input) => {
    const row = await upsertWeight(ctx.db, ctx.user.id, { date: resolveDate(input.date, ctx), weightKg: input.weight_kg, note: input.note })
    return { saved: true, weight: { date: row.date, weight_kg: row.weightKg } }
  },
})

/** A food this person added (the one an edit starts from). */
async function ownCustomFood(ctx: ToolCtx, id: string) {
  if (!z.uuid().safeParse(id).success) throw notFound('food')
  const [f] = await ctx.db.select().from(foods).where(and(eq(foods.id, id), eq(foods.source, 'user'), eq(foods.createdBy, ctx.user.id))).limit(1)
  if (!f) throw notFound('food')
  return f
}

export const customFoodTool = defineTool({
  name: 'save_custom_food',
  title: 'Add a food to the catalogue',
  description:
    'Add a product to this server\'s shared food catalogue (or change one this person added, with id): values per 100 g or 100 ml from the label, energy required, plus portions. With id, whatever is left out keeps its stored value; but changing per (100g <-> 100ml) replaces the label values (give them again) and clears servings and package size unless given, and a food stored per serving needs per and its label values. Others on the server see it after the admin has checked it; this person can log it right away. For a one-off meal use log_quick_entry instead.',
  scope: 'catalogue:write',
  annotations: WRITE,
  input: z.object({
    id: idInput('food').optional(),
    name: z.string().trim().min(1).max(200).optional().describe('Required for a new food; with id, leaving it out keeps it'),
    brand: z.string().trim().max(120).nullable().optional().describe('With id: null removes it, leaving it out keeps it'),
    barcode: z.string().trim().max(20).nullable().optional().describe('With id: null removes it, leaving it out keeps it'),
    per: z.enum(['100g', '100ml']).optional().describe('Required for a new food; with id, leaving it out keeps the stored basis. Changing it replaces the label values (give them again) and clears servings and package size unless given; a food stored per serving needs it'),
    ...nutrientFields(() => z.number().min(0).max(100000).nullable().optional()),
    other: z.record(z.string(), z.number().min(0).max(100000).nullable()).optional().describe('Further nutrients by field name, e.g. { "iron_mg": 3.1 }; with id, null removes one'),
    servings: z.array(z.object({ label: z.string().trim().min(1).max(80), grams_or_ml: z.number().positive().max(100000) })).max(10).optional(),
    request_id: requestId,
  }),
  // with id this is a patch: what the call leaves out keeps its stored value
  run: async (ctx, input) => once(ctx, 'save_custom_food', input, async (c) => {
    if (!input.id && (input.name === undefined || input.per === undefined)) throw new ToolError('invalid_input', 'A new food needs name and per (100g or 100ml)')
    const given = toCodes(input, input.other as Record<string, number | null> | undefined)
    const stored = input.id ? await ownCustomFood(c, input.id as string) : undefined
    // a food stored per serving (an import) has no g or ml basis to keep: the edit must say per
    if (stored && !input.per && stored.basisUnit !== 'g' && stored.basisUnit !== 'ml') throw new ToolError('invalid_input', 'This food is stored per serving: give per (100g or 100ml) and its label values.')
    // an edit that does not say per keeps the stored basis: a patch never switches g and ml
    const basisUnit: 'g' | 'ml' = input.per ? (input.per === '100ml' ? 'ml' : 'g') : stored!.basisUnit === 'ml' ? 'ml' : 'g'
    const sameBasis = !stored || stored.basisUnit === basisUnit
    // a basis change is no patch: stored values per 100 g would be read as per 100 ml, so the label
    // values are exactly the given ones (energy required, as for a new food)
    if (stored && !sameBasis && (given.energy === undefined || given.energy === null)) throw new ToolError('invalid_input', 'Changing the basis (per 100g or 100ml) replaces the label values: give energy_kcal and the other values again')
    const nutrients: Record<string, number> = sameBasis ? { ...(stored?.nutrients as Record<string, number> | undefined) } : {}
    for (const [code, v] of Object.entries(given)) {
      if (v === null) delete nutrients[code]
      else nutrients[code] = v
    }
    const newServings = input.servings as { label: string; grams_or_ml: number }[] | undefined
    const body = contributionSchema.parse({
      name: (input.name as string | undefined) ?? stored!.name,
      brand: input.brand !== undefined ? input.brand : (stored?.brand ?? null),
      barcode: input.barcode !== undefined ? input.barcode : (stored?.barcode ?? null),
      category: stored?.category ?? null,
      density: stored?.density ?? null,
      packageQuantity: sameBasis ? (stored?.packageQuantity ?? null) : null,
      basisUnit,
      nutrients,
      servings: newServings
        ? newServings.map((s) => ({ label: s.label, quantity: s.grams_or_ml, unit: basisUnit }))
        : sameBasis ? (stored?.servings ?? []).map((s) => ({ label: s.label, quantity: s.quantity, unit: s.unit })) : [],
    })
    const row = input.id ? await updateContribution(c.db, c.user, input.id as string, body) : await contributeFood(c.db, c.user, body)
    return { saved: true, food: foodOut(row, true) }
  }),
})

/**
 * The only tool that asks Open Food Facts. What it finds is stored in the shared catalogue, as in the
 * app, so it needs the write permission; search_foods and lookup_barcode only read the catalogue.
 */
export const searchFoodOnlineTool = defineTool({
  name: 'search_food_online',
  title: 'Search Open Food Facts',
  description:
    'Ask Open Food Facts for a food by name (`query`) or by EAN/UPC `barcode` (exactly one), when search_foods or lookup_barcode found nothing fitting. Products found are saved to this server\'s catalogue and returned with ids to log with. Slower and rate limited. When `lookup_incomplete` is true the service could not be reached: try again later rather than concluding the product does not exist.',
  scope: 'nutrition:write',
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  input: z
    .object({ query: z.string().trim().min(2).max(120).optional(), barcode: z.string().trim().min(1).max(32).optional() })
    .refine((v) => (v.query === undefined) !== (v.barcode === undefined), { message: 'Send either query or barcode, not both and not neither' }),
  run: async (ctx, input) => {
    if (input.barcode !== undefined) {
      limit('barcode', ctx.user.id, LIMITS.externalLookup)
      const r = await lookupBarcode(ctx.db, ctx.user.id, input.barcode)
      if (r.status === 'found') return { status: 'found', food: foodOut(r.food, true) }
      if (r.status === 'found_transient')
        return { status: 'found_transient', food: { name: r.food.name, brand: r.food.brand, per: r.food.basisUnit === 'serving' ? '1 serving' : `100 ${r.food.basisUnit}`, nutrients: formatNutrients(r.food.nutrients) }, note: 'This provider\'s data cannot be stored; log it as a quick entry with the values for the amount eaten.' }
      if (r.status === 'not_found')
        return { status: 'not_found', barcode: r.barcode, ...(r.providerErrors.length ? { lookup_incomplete: true, note: 'Open Food Facts could not be reached just now; try again in a moment.' } : {}) }
      return INVALID_BARCODE
    }
    const query = input.query!
    if (!config().OFF_ENABLED) throw new ToolError('provider_unavailable', 'Open Food Facts is not enabled on this server')
    limit('external-search', ctx.user.id, LIMITS.externalSearch)
    const countryTag = ctx.user.settings.offCountry ? (offCountryTag(ctx.user.settings.offCountry) ?? undefined) : undefined
    const found = await searchExternal(ctx.db, ctx.user.id, 'off', query, { countryTag })
    return { query, items: found.slice(0, 10).map((f) => foodOut(f)) }
  },
})

export const WRITE_TOOLS = [logFoodsTool, logQuickTool, logSavedMealTool, updateEntryTool, copyTool, saveMealTool, updateSavedMealTool, dayNoteTool, weightTool, searchFoodOnlineTool, customFoodTool]

