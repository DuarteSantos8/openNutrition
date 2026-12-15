// Read tools (permission nutrition:read). They call the same services as the app's screens, so
// the numbers are the app's numbers; nothing here changes data.
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import { diaryEntries, type MacroTargets } from '@/db/schema'
import { DRI_CODES } from '@/lib/nutrients/dri'
import { offCountryTag } from '@/lib/offCountry'
import { targetsFor } from '@/modules/account/service'
import { history, listMeasurements, listWeights, nutrientReport, nutrientSources, patterns, rangeAverages } from '@/modules/analytics/service'
import { computeEntry, frequentFoods, getDay, listFavourites, listSavedMeals, recentFoods } from '@/modules/diary/service'
import { listMyServings } from '@/modules/foods/servings'
import { getFood, lookupBarcode, searchExternal, searchFoods, searchSchema, type Food } from '@/modules/foods/service'
import { searchKey } from '@/modules/foods/text'
import { getOwnRecipe, listRecipes, recipeDto, snapshotFromRecipe } from '@/modules/recipes/service'
import { config } from '@/server/config'
import { limit, notFound } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'
import { todayOf, type ToolCtx } from '../context'
import { dateInput, resolveDate } from '../dates'
import { formatNutrients } from '../format'
import { defineTool, type ToolAnnotations } from '../tool'
import { entryOut, foodOut, idInput, nutrientsDiff, rangeInput, remainingOut, resolveRange, servingsOut, targetsOut, totalsOut, unitsFor } from './shape'

const pick = <T extends Record<string, unknown>>(o: T, keys: (keyof T)[]) => Object.fromEntries(keys.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]))

const READ: ToolAnnotations = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
const READ_ONLINE: ToolAnnotations = { ...READ, openWorldHint: true }

/** What get_day answers, also used by the write tools to show the day after a change. */
const COMPLETENESS_NOTE = 'partial, unknown and missing describe the food entries only; totals and remaining include supplements (totals_food_only is food alone).'

export async function dayView(ctx: ToolCtx, date: string) {
  const day = await getDay(ctx.db, ctx.user, date)
  const t = await targetsFor(ctx.db, ctx.user, date)
  const tz = todayOf(ctx)
  const count = day.totals.food.count
  const supplements = day.totals.supplements.count > 0
  return {
    day,
    targets: t.current as MacroTargets | null,
    view: {
      date,
      timezone: tz.timezone,
      ...(tz.source === 'utc' ? { timezone_note: 'No time zone is set for this account; "today" follows UTC. It can be set in Settings.' } : {}),
      logged: count > 0,
      entry_count: count,
      meals: day.meals.filter((m) => m.entries.length).map((m) => ({ id: m.id, name: m.name, entries: m.entries.map((e) => entryOut({ ...e, userId: ctx.user.id })), subtotal: formatNutrients(m.subtotal.totals) })),
      ...(day.drinks.entries.length ? { drinks: { ml: day.drinks.ml, entries: day.drinks.entries.map((e) => ({ ...entryOut({ ...e, userId: ctx.user.id }), ml: e.ml })) } } : {}),
      // what Today shows: food plus supplements that count toward totals; completeness from the food
      ...totalsOut(day.totals.combined),
      ...pick(totalsOut(day.totals.food), ['unknown', 'missing']),
      ...(count ? { estimated_entries: [...day.meals.flatMap((m) => m.entries), ...day.drinks.entries].filter((e) => e.estimated).length } : {}),
      ...(supplements ? { totals_food_only: formatNutrients(day.totals.food.totals), supplements_included: true, completeness_note: COMPLETENESS_NOTE } : {}),
      targets: targetsOut(t.current),
      ...(t.current ? { remaining: remainingOut(day.totals.combined, t.current as MacroTargets, day.totals.food, day.drinks.ml) } : {}),
      ...(t.day.training !== null ? { training_day: t.day.training } : {}),
      ...(day.note ? { note: day.note } : {}),
      meal_slots: ctx.user.settings.mealSlots.map((s) => s.id).concat('drinks'),
    },
  }
}

export const getDayTool = defineTool({
  name: 'get_day',
  title: 'Day overview',
  description:
    'Everything logged on one day, by meal, with entry ids, the day totals (what the app\'s Today screen shows), that day\'s targets (training or rest day included), what is left of each target, and the day note. Use for "what have I eaten today", calories and protein so far. Values not stated by every entry are listed in `partial` (the total is a lower bound).',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ date: dateInput.optional() }),
  run: async (ctx, { date }) => (await dayView(ctx, resolveDate(date, ctx))).view,
})

export const getEntryTool = defineTool({
  name: 'get_diary_entry',
  title: 'One diary entry',
  description: 'One logged entry by id: amount, unit, every known nutrient, and the units its amount can be changed to.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ id: idInput('entry') }),
  run: async (ctx, { id }) => {
    if (!z.uuid().safeParse(id).success) throw notFound('entry')
    const [e] = await ctx.db.select().from(diaryEntries).where(and(eq(diaryEntries.id, id), eq(diaryEntries.userId, ctx.user.id))).limit(1)
    if (!e) throw notFound('entry')
    return { entry: entryOut(e, true) }
  },
})

export const getTargetsTool = defineTool({
  name: 'get_targets',
  title: 'Daily targets',
  description: 'The nutrition targets for a day: energy, protein, carbohydrate, fat, fibre, sugars, sodium and water. On training or rest days the app adjusts carbs; `base` is what the person set.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ date: dateInput.optional() }),
  run: async (ctx, { date }) => {
    const d = resolveDate(date, ctx)
    const t = await targetsFor(ctx.db, ctx.user, d)
    const since = [...t.history].filter((h) => h.effectiveFrom <= d).sort((a, b) => (a.effectiveFrom < b.effectiveFrom ? 1 : -1))[0]
    return {
      date: d,
      targets: targetsOut(t.current),
      base: targetsOut(t.base),
      ...(t.day.training !== null ? { training_day: t.day.training, adjustment_kcal: t.day.delta } : {}),
      effective_from: since?.effectiveFrom ?? null,
      recent_changes: t.history.slice(-5).map((h) => ({ from: h.effectiveFrom, targets: targetsOut(h.targets) })),
    }
  },
})

const MAX_DAY_ROWS = 92

export const historyTool = defineTool({
  name: 'get_nutrition_history',
  title: 'Nutrition history and averages',
  description:
    'Totals per logged day for a date range, averages over the logged days, and how often the energy and protein targets were met. Days without entries are left out of averages (never counted as zero). Up to 92 days come day by day; longer ranges (up to two years) by week or month.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ ...rangeInput, by: z.enum(['day', 'week', 'month']).optional().describe('Grouping; default day up to 92 days, else week') }),
  run: async (ctx, input) => {
    const { from, to } = resolveRange(ctx, input)
    const h = await history(ctx.db, ctx.user, from, to)
    const avg = rangeAverages(h.days)
    const by = input.by ?? (h.days.length <= MAX_DAY_ROWS ? 'day' : 'week')
    const logged = h.days.filter((d) => d.logged)
    const judged = logged.filter((d) => !d.incomplete && d.targets?.energy)
    const energyHit = judged.filter((d) => Math.abs((d.food.energy ?? 0) - d.targets!.energy) <= d.targets!.energy * 0.1).length
    const withProtein = logged.filter((d) => d.targets?.protein && d.food.protein !== undefined)
    const proteinHit = withProtein.filter((d) => d.food.protein! >= d.targets!.protein).length
    const period = (p: { period: string; days: number; loggedDays: number; incompleteDays: number; average: Record<string, number> }) => ({ period: p.period, days: p.days, logged_days: p.loggedDays, incomplete_days: p.incompleteDays, average: formatNutrients(p.average) })
    return {
      from,
      to,
      summary: { days: avg.days, logged_days: avg.loggedDays, incomplete_days: avg.incompleteDays, average: formatNutrients(avg.average) },
      adherence: {
        energy_within_10_percent: { days: energyHit, of_days: judged.length },
        protein_target_reached: { days: proteinHit, of_days: withProtein.length },
      },
      ...(by === 'day' && h.days.length <= MAX_DAY_ROWS
        ? { days: logged.map((d) => ({ date: d.date, ...formatNutrients(d.food), ...(d.incomplete ? { incomplete: true } : {}), ...(d.estimatedShare ? { estimated_share: Math.round(d.estimatedShare * 100) / 100 } : {}), ...(d.targets?.energy ? { target_energy_kcal: Math.round(d.targets.energy) } : {}) })) }
        : {}),
      ...(by === 'week' || (by === 'day' && h.days.length > MAX_DAY_ROWS) ? { weeks: h.weeks.map(period) } : {}),
      ...(by === 'month' ? { months: h.months.map(period) } : {}),
      note: 'Averages are over days with entries; days without entries are not counted as zero. incomplete: an entry that day had no energy value, so the day total is a lower bound.',
    }
  },
})

export const compareTool = defineTool({
  name: 'compare_nutrition',
  title: 'Compare two periods',
  description: 'Average daily intake of two date ranges side by side, with the difference (a minus b). For "this week compared with last week". Averages are over logged days only.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ a_from: z.string(), a_to: z.string(), b_from: z.string(), b_to: z.string() }),
  run: async (ctx, input) => {
    const one = async (f: string, t: string) => {
      const r = resolveRange(ctx, { from: f, to: t }, 366)
      const avg = rangeAverages((await history(ctx.db, ctx.user, r.from, r.to)).days)
      return { from: r.from, to: r.to, logged_days: avg.loggedDays, incomplete_days: avg.incompleteDays, average: formatNutrients(avg.average) }
    }
    const a = await one(input.a_from, input.a_to)
    const b = await one(input.b_from, input.b_to)
    return { a, b, difference: nutrientsDiff(a.average, b.average) }
  },
})

export const patternsTool = defineTool({
  name: 'get_eating_patterns',
  title: 'Eating patterns',
  description: 'What stands out in the last eight weeks (the app\'s Insights): weekends against weekdays, protein at breakfast, the weekday that tends to go over, the foods eaten most.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({}),
  run: async (ctx) => patterns(ctx.db, ctx.user, todayOf(ctx).date) as Promise<Record<string, unknown>>,
})

export const nutrientReportTool = defineTool({
  name: 'get_nutrient_report',
  title: 'Vitamins and minerals',
  description:
    'Average vitamins and minerals over a range against reference values, with how much of the diary states each one (coverage) and the main sources. Give `nutrient` (e.g. iron, vitamin_d) for foods that bring more of it.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ ...rangeInput, nutrient: z.enum(DRI_CODES as [string, ...string[]]).optional() }),
  run: async (ctx, input) => {
    const { from, to } = resolveRange(ctx, input, 366)
    const r = await nutrientReport(ctx.db, ctx.user, from, to)
    const out: Record<string, unknown> = {
      from,
      to,
      logged_days: r.days,
      items: r.items.map((i) => ({ nutrient: i.code, unit: i.unit, average: i.avg, reference: i.reference, percent_of_reference: i.pct, coverage: i.coverage, status: i.status, main_sources: i.sources })),
    }
    if (input.nutrient) {
      const s = await nutrientSources(ctx.db, ctx.user, input.nutrient as never, '100g', to)
      out.where_to_get_more = { unit: s.unit, from_your_diary: (s.mine as unknown[]).slice(0, 5), from_the_catalogue: (s.catalogue as { name: string; amount: number }[]).slice(0, 8).map((c) => ({ name: c.name, per_100g: c.amount })) }
    }
    return out
  },
})

/** Close matches whose energy differs by more than 10 %: the assistant should ask which one. */
function ambiguous(q: string, items: Food[]): boolean {
  const tokens = searchKey(q).split(/\s+/).filter(Boolean)
  const close = items.filter((f) => tokens.every((t) => searchKey(f.name, f.brand).includes(t))).slice(0, 4)
  const kcal = close.map((f) => f.nutrients.energy).filter((v): v is number => v !== undefined)
  return close.length > 1 && kcal.length > 1 && Math.max(...kcal) - Math.min(...kcal) > 0.1 * Math.max(...kcal)
}

export const searchFoodsTool = defineTool({
  name: 'search_foods',
  title: 'Search foods',
  description:
    'Search the food catalogue on this server by name and brand (typos are fine). Returns ids to log with, nutrients per 100 g / 100 ml / serving, and the units each can be logged in. online: true also asks Open Food Facts (slower, rate limited) when the catalogue has nothing fitting. When `ambiguous` is true, ask the person which one they mean.',
  scope: 'nutrition:read',
  annotations: READ_ONLINE,
  input: z.object({ query: z.string().trim().min(1).max(120), online: z.boolean().optional(), page: z.number().int().min(1).max(20).optional() }),
  run: async (ctx, input) => {
    const page = input.page ?? 1
    const local = await searchFoods(ctx.db, ctx.user.id, searchSchema.parse({ q: input.query, page, pageSize: 10 }), ctx.user.locale)
    let items = local.items
    if (input.online && config().OFF_ENABLED) {
      limit('external-search', ctx.user.id, LIMITS.externalSearch)
      const countryTag = ctx.user.settings.offCountry ? (offCountryTag(ctx.user.settings.offCountry) ?? undefined) : undefined
      const found = await searchExternal(ctx.db, ctx.user.id, 'off', input.query, { countryTag })
      const seen = new Set(items.map((i) => i.id))
      items = [...items, ...found.filter((f) => !seen.has(f.id)).slice(0, 10)]
    }
    return { query: input.query, page, has_more: local.hasMore, ambiguous: ambiguous(input.query, items), items: items.map((f) => foodOut(f)) }
  },
})

export const barcodeTool = defineTool({
  name: 'lookup_barcode',
  title: 'Look up a barcode',
  description: 'Find a packaged product by its EAN or UPC barcode: this server\'s catalogue first, then Open Food Facts. Returns the food with its id when found.',
  scope: 'nutrition:read',
  annotations: READ_ONLINE,
  input: z.object({ barcode: z.string().trim().min(1).max(32) }),
  run: async (ctx, { barcode }) => {
    limit('barcode', ctx.user.id, LIMITS.externalLookup)
    const r = await lookupBarcode(ctx.db, ctx.user.id, barcode)
    if (r.status === 'found') return { status: 'found', food: foodOut(r.food, true) }
    if (r.status === 'found_transient')
      return { status: 'found_transient', food: { name: r.food.name, brand: r.food.brand, per: r.food.basisUnit === 'serving' ? '1 serving' : `100 ${r.food.basisUnit}`, nutrients: formatNutrients(r.food.nutrients) }, note: 'This provider\'s data cannot be stored; log it as a quick entry with the values for the amount eaten.' }
    if (r.status === 'not_found') return { status: 'not_found', barcode: r.barcode }
    return { status: 'invalid', note: 'Not a valid EAN-13, EAN-8, UPC-A or UPC-E code' }
  },
})

export const getFoodTool = defineTool({
  name: 'get_food',
  title: 'One food',
  description: 'One catalogue food by id: every known nutrient per 100 g / 100 ml / serving, its portions (and the person\'s own portions) and the units it can be logged in.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ id: idInput('food') }),
  run: async (ctx, { id }) => {
    const f = await getFood(ctx.db, ctx.user.id, id)
    const mine = await listMyServings(ctx.db, ctx.user.id, id)
    const out = foodOut(f, true)
    return { food: { ...out, units: [...out.units, ...mine.map((s) => `serving:${s.id}`)], servings: [...servingsOut(f.servings), ...servingsOut(mine)] } }
  },
})

export const myFoodsTool = defineTool({
  name: 'list_my_foods',
  title: 'My usual foods',
  description: 'Foods this person logged recently, most often (last 90 days, optionally in one meal), or marked as favourites, each with the amount used last time. Quick entries are not foods and do not appear here.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ kind: z.enum(['recent', 'frequent', 'favourites']), meal: z.string().max(32).optional().describe('frequent only: one meal slot id') }),
  run: async (ctx, { kind, meal }) => {
    type Row = Omit<Food, 'searchText' | 'importRunId'> & { times?: number; last?: { amount: number; unit: string; mealSlot: string } }
    const rows: Row[] =
      kind === 'recent' ? await recentFoods(ctx.db, ctx.user.id, 20) : kind === 'frequent' ? await frequentFoods(ctx.db, ctx.user.id, { today: todayOf(ctx).date, meal, limit: 20 }) : (((await listFavourites(ctx.db, ctx.user.id)) as Row[]))
    return { kind, items: rows.map((r) => ({ ...foodOut(r), ...(r.times ? { times: r.times } : {}), ...(r.last ? { last: { amount: r.last.amount, unit: r.last.unit, meal: r.last.mealSlot } } : {}) })) }
  },
})

export const savedMealsTool = defineTool({
  name: 'list_saved_meals',
  title: 'Saved meals',
  description: 'The person\'s saved meals (meals they log again and again, like "my overnight oats") with their totals; with an id, the items of one meal.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ id: idInput('saved meal').optional() }),
  run: async (ctx, { id }) => {
    const meals = await listSavedMeals(ctx.db, ctx.user.id)
    if (!id) return { items: meals.map((m) => ({ id: m.id, name: m.name, item_count: m.items.length, ...totalsOut(m.totals) })) }
    const m = meals.find((x) => x.id === id)
    if (!m) throw notFound('saved meal')
    return {
      meal: {
        id: m.id,
        name: m.name,
        ...totalsOut(m.totals),
        items: m.items.map((i) => ({ name: i.name, ...(i.snapshot.brand ? { brand: i.snapshot.brand } : {}), amount: i.amount, unit: i.unit, nutrients: formatNutrients(computeEntry(i.snapshot, i.amount, i.unit).nutrients) })),
      },
    }
  },
})

export const recipesTool = defineTool({
  name: 'list_recipes',
  title: 'Recipes',
  description: 'The person\'s recipes with nutrients per portion; with an id, one recipe with its ingredients and the units it can be logged in (serving:portion, or grams when the cooked weight is known).',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object({ id: idInput('recipe').optional() }),
  run: async (ctx, { id }) => {
    if (!id) {
      const list = await listRecipes(ctx.db, ctx.user.id)
      return { items: list.map((r) => ({ id: r.id, name: r.name, servings: r.servings, per_portion: formatNutrients(r.nutrition.perServing) })) }
    }
    const { recipe, ingredients } = await getOwnRecipe(ctx.db, ctx.user.id, id)
    const dto = recipeDto(recipe, ingredients)
    return {
      recipe: {
        id: recipe.id,
        name: recipe.name,
        servings: recipe.servings,
        ...(dto.nutrition.weightG ? { cooked_weight_g: Math.round(dto.nutrition.weightG) } : {}),
        per_portion: formatNutrients(dto.nutrition.perServing),
        total: formatNutrients(dto.nutrition.total),
        units: unitsFor(snapshotFromRecipe(recipe, ingredients)),
        ingredients: dto.ingredients.map((i) => ({ name: i.name, ...(i.brand ? { brand: i.brand } : {}), amount: i.amount, unit: i.unit })),
        ...(recipe.notes ? { notes: recipe.notes } : {}),
      },
    }
  },
})

export const bodyTool = defineTool({
  name: 'get_body_metrics',
  title: 'Weight and measurements',
  description: 'Weigh-ins (kg) and body measurements (cm, body fat in %) for a date range.',
  scope: 'nutrition:read',
  annotations: READ,
  input: z.object(rangeInput),
  run: async (ctx, input) => {
    const { from, to } = resolveRange(ctx, input)
    const weights = await listWeights(ctx.db, ctx.user.id, from, to)
    const ms = await listMeasurements(ctx.db, ctx.user.id, from, to)
    return {
      from,
      to,
      weights: weights.map((w) => ({ date: w.date, weight_kg: w.weightKg, ...(w.source !== 'manual' ? { source: w.source } : {}) })),
      measurements: ms.map((m) => ({ date: m.date, kind: m.kind, value: m.value, unit: m.kind === 'bodyFat' ? '%' : 'cm' })),
    }
  },
})

export const READ_TOOLS = [getDayTool, getEntryTool, getTargetsTool, historyTool, compareTool, patternsTool, nutrientReportTool, searchFoodsTool, barcodeTool, getFoodTool, myFoodsTool, savedMealsTool, recipesTool, bodyTool]
