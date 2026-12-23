// The library part of an import (#163): own recipes and foods from one file. planLibrary says what would
// come over and which food each ingredient is, without writing; applyLibrary writes what the plan and the
// person's choices add up to. Ingredients are looked up in the file itself, then the own foods, then the
// catalogue; only the same name counts as certain, everything else is for the person to say.
import { and, eq, inArray, ne } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { foods, recipes, userImports } from '@/db/schema'
import { disagree, estimated, mergeLibraries, nameKey, type Library } from '@/lib/import/library'
import { fitAmount, MAX_AMOUNT, recipeState, type LibraryChoices, type LibraryPlan, type LibraryRecipe, type PickFood, type PlanItem } from '@/lib/import/library-plan'
import { energyLooksInconsistent, nutrientsFor, type NutritionBasis } from '@/lib/nutrients/calc'
import { completeness, type NutrientFlags } from '@/lib/nutrients/registry'
import { basisFromSnapshot, snapshotFromFood } from '@/modules/diary/snapshot'
import { searchFoods, type Food, type SearchInput } from '@/modules/foods/service'
import { englishFor } from '@/modules/foods/terms'
import { searchKey } from '@/modules/foods/text'
import { insertRecipe } from '@/modules/recipes/service'
import { LICENSES } from '@/modules/sources/licenses'
import { HttpError } from '@/server/http'
import type { User } from '@/server/session'

/** each unknown ingredient is a search in the catalogue, and all of them have to fit into one request */
const MAX_INGREDIENTS = 500
const MAX_RECIPES = 1000
const MAX_FOODS = 5000

const quantity = z.object({ amount: z.number().positive().max(MAX_AMOUNT), unit: z.string().min(1).max(40) })
export const choicesSchema = z.object({
  items: z.record(z.string().max(400), z.union([z.object({ use: z.literal('food'), id: z.string().max(400) }), z.object({ use: z.literal('row') }), z.object({ use: z.literal('out') })])).default({}),
  lines: z.record(z.string().max(40), z.union([quantity, z.literal('out')])).default({}),
  recipes: z.record(z.string().max(400), z.enum(['food', 'out'])).default({}),
})

export type Made = ['recipe' | 'food', string, string]

const pick = (f: Food): PickFood => ({ id: f.id, name: f.name, brand: f.brand, basis: basisFromSnapshot(snapshotFromFood(f)) })

// says how fresh it is or how it is cut, not which food it is
const NEUTRAL = new Set(['raw', 'fresh', 'chopped', 'diced', 'sliced', 'minced', 'grated', 'roh', 'rohe', 'roher', 'frisch', 'frische', 'frischer', 'gehackt', 'gewurfelt', 'geschnitten', 'gerieben', 'cru', 'crue', 'frais', 'fraiche', 'crudo', 'cruda', 'fresco', 'fresca'])
/** The words of a name in any order, without plural endings: "Chicken breast" is "Chicken, breast, raw". */
function words(name: string): string {
  const all = searchKey(name).replace(/[^\p{L}\p{N}%.]+/gu, ' ').split(' ').filter(Boolean).map((w) => (/^\p{L}{4,}$/u.test(w) ? w.replace(/(es|s)$/, '') : w))
  const content = all.filter((w) => !NEUTRAL.has(w))
  return (content.length ? content : all).sort().join(' ') || nameKey(name)
}
const sameName = (f: Food, item: { name: string; brand: string | null }) => {
  const want = words(item.name)
  if (![f.name, ...Object.values(f.names ?? {})].some((n) => n && words(n) === want)) return false
  // one maker's product is not certain when the file names no maker, or another one
  return nameKey(f.brand ?? '') === nameKey(item.brand ?? '')
}

/**
 * Close enough to offer: what the food is (its name up to the first comma) shares a word with the ingredient.
 * "Olive oil" also finds "Anchovies, canned in olive oil", and that is nobody's olive oil.
 */
function similar(f: Food, name: string, locale: string): boolean {
  const own = searchKey(name).split(' ')
  const want = new Set([name, ...englishFor(own.join(' '), locale), ...own.flatMap((w) => englishFor(w, locale))].flatMap((n) => words(n).split(' ')))
  return [f.name, ...Object.values(f.names ?? {})].some((n) => n && words(n.split(/[,(]/)[0]).split(' ').some((w) => want.has(w)))
}

/** What the own foods and recipes hold already, and what earlier imports made of which name. */
async function already(db: Db, userId: string) {
  const own = await db.select().from(foods).where(and(eq(foods.createdBy, userId), eq(foods.source, 'user'), ne(foods.status, 'rejected')))
  const byId = new Map(own.map((f) => [f.id, f]))
  const byKey = new Map<string, Set<Food>>()
  // the same but for accents and punctuation: worth offering, not certain
  const alike = new Map<string, Food>()
  const put = (k: string, f: Food) => byKey.set(k, (byKey.get(k) ?? new Set()).add(f))
  for (const f of own) {
    put(nameKey(f.name, f.brand), f)
    put(nameKey(f.name), f)
    if (f.nutrients.energy !== undefined) alike.set(searchKey(f.name), f)
  }
  const mine = await db.select({ id: recipes.id, name: recipes.name }).from(recipes).where(eq(recipes.userId, userId))
  const recipeKeys = new Set(mine.map((r) => nameKey(r.name)))
  const ids = new Set(mine.map((r) => r.id))
  // renamed since, or a recipe kept as one food: still the same thing of the file
  const madeFood = new Map<string, Food>()
  for (const run of await db.select({ stats: userImports.stats }).from(userImports).where(and(eq(userImports.userId, userId), eq(userImports.app, 'library'))))
    for (const [kind, id, key] of run.stats.made ?? []) {
      if (kind === 'recipe' && (ids.has(id) || byId.has(id))) recipeKeys.add(key)
      if (kind === 'food' && byId.has(id)) madeFood.set(key, byId.get(id)!)
    }
  const food = (key: string) => {
    const same = [...(byKey.get(key) ?? [])]
    return madeFood.get(key) ?? same.find((f) => nameKey(f.name, f.brand) === key) ?? null
  }
  return { byId, byKey, alike, recipeKeys, madeFood, food }
}

/** One portion of a food that is a recipe under another name, as numbers for that recipe. */
function portionOf(b: NutritionBasis): NutritionBasis | null {
  if (b.basisUnit !== 'serving' && !b.servings?.length) return null
  if (b.nutrients.energy === undefined) return null
  return b
}

export async function planLibrary(db: Db, user: User, list: Library[], asked: LibraryChoices): Promise<{ plan: LibraryPlan; picked: Record<string, PickFood>; choices: LibraryChoices }> {
  // an answer can be older than the last import: what it names may be a food of one's own by now
  const choices: LibraryChoices = { ...asked, items: { ...asked.items } }
  const lib = mergeLibraries(list)
  if (lib.recipes.length > MAX_RECIPES || lib.foods.length > MAX_FOODS) throw new HttpError(413, 'too_many_rows', `At most ${MAX_RECIPES} recipes and ${MAX_FOODS} foods per import`)
  const have = await already(db, user.id)
  const isNew = (r: LibraryRecipe) => !have.recipeKeys.has(r.key)

  const usedIn = new Map<string, Set<string>>()
  // by name: rows of one name whose numbers disagree are several items, but still that name
  for (const r of lib.recipes) for (const l of r.lines) usedIn.set(nameKey(l.name, l.brand), (usedIn.get(nameKey(l.name, l.brand)) ?? new Set()).add(r.key))
  const usedElsewhere = (item: string, recipe: string) => [...(usedIn.get(item) ?? [])].some((k) => k !== recipe)
  const recipeByKey = new Map(lib.recipes.map((r) => [r.key, r]))
  const lookalikes: string[] = []
  const known: string[] = lib.recipes.filter((r) => !isNew(r)).map((r) => r.name)
  const fileFoods = new Map<string, PickFood>()
  const byName = new Map<string, PickFood | null>()
  const alike = new Map<string, PickFood>()
  const newFoods: LibraryPlan['foods'] = []
  for (const f of lib.foods) {
    const nameOnly = nameKey(f.name)
    const recipe = recipeByKey.get(nameOnly)
    // the recipe again as a food. It stays out, unless another recipe has it as an ingredient: that one would have a gap
    if (recipe && !usedElsewhere(f.key, recipe.key) && !usedElsewhere(nameOnly, recipe.key)) {
      lookalikes.push(f.name)
      recipe.whole ??= portionOf(f.basis)
      continue
    }
    const there = have.food(f.key)
    if (there) known.push(f.name)
    else newFoods.push({ key: f.key, name: f.name, brand: f.brand, basis: f.basis })
    const p = there ? pick(there) : { id: `file:${f.key}`, name: f.name, brand: f.brand, basis: f.basis }
    fileFoods.set(f.key, p)
    // without its brand a name counts only while one food of the file has it
    byName.set(nameOnly, byName.has(nameOnly) ? null : p)
    alike.set(searchKey(f.name), p)
  }

  const fresh = lib.recipes.filter(isNew)
  const items: Record<string, PlanItem> = {}
  for (const l of fresh.flatMap((r) => r.lines)) items[l.item] ??= { key: l.item, name: l.name, brand: l.brand, sure: false, food: null, row: lib.rows[l.item] ?? null }

  const lines = new Map<string, LibraryRecipe['lines']>()
  for (const l of fresh.flatMap((r) => r.lines)) {
    const same = lines.get(l.item)
    if (same) same.push(l)
    else lines.set(l.item, [l])
  }
  // the row's own numbers say otherwise (dry rice, cooked rice): the name alone is not enough then
  const agrees = (it: PlanItem, food: PickFood) =>
    !(it.row && it.row.basisUnit === food.basis.basisUnit && disagree(it.row, food.basis, lib.rowGiven[it.key])) &&
    (lines.get(it.key) ?? []).every((l) => {
      const said = lib.lineEnergy[l.id]
      const q = said === undefined ? null : fitAmount(food.basis, l)
      if (said === undefined || !q) return true
      const ours = nutrientsFor(food.basis, q).nutrients.energy ?? 0
      return Math.abs(ours - said) <= Math.max(25, 0.25 * Math.max(ours, said))
    })

  const search: PlanItem[] = []
  for (const it of Object.values(items)) {
    // answered already (the preview asked): no need to look it up again
    const c = choices.items[it.key]
    if (c?.use === 'row' && it.row) {
      // these numbers were made a food before: that one, not a second
      const before = [have.madeFood.get(it.key), ...(have.byKey.get(nameKey(it.name, it.brand)) ?? [])].find((f) => f && f.nutrients.energy !== undefined && !disagree(it.row!, pick(f).basis, lib.rowGiven[it.key]))
      if (before) choices.items[it.key] = { use: 'food', id: before.id }
    }
    if (c && c.use !== 'food') continue
    if (c && !c.id.startsWith('file:') && !have.byId.has(c.id)) continue
    const key = nameKey(it.name, it.brand)
    const inFile = fileFoods.get(key) ?? (it.brand ? null : byName.get(key))
    if (inFile) {
      it.food = inFile
      it.named = true
      it.sure = agrees(it, inFile)
      continue
    }
    const own = [...(have.byKey.get(key) ?? [])].filter((f) => f.nutrients.energy !== undefined)
    const exact = own.filter((f) => nameKey(f.name, f.brand) === key)
    const named = (exact.length ? exact : own).map(pick)
    const right = named.filter((f) => agrees(it, f))
    if (named.length) {
      it.food = right[0] ?? named[0]
      it.named = true
      it.sure = right.length === 1
      continue
    }
    const near = alike.get(searchKey(it.name)) ?? have.alike.get(searchKey(it.name))
    if (near && searchKey(it.name)) {
      it.food = 'basis' in near ? near : pick(near)
      continue
    }
    if (!c) search.push(it)
  }
  if (search.length > MAX_INGREDIENTS) throw new HttpError(413, 'too_many_rows', `At most ${MAX_INGREDIENTS} different ingredients per import`)

  const lookUp = async (it: PlanItem) => {
    const { items: hits } = await searchFoods(db, user.id, { q: [it.name, it.brand].filter(Boolean).join(' ').slice(0, 120), page: 1, pageSize: 8, complete: false, sort: 'relevance' } as SearchInput, user.locale)
    const usable = hits.filter((f) => f.nutrients.energy !== undefined)
    const same = usable.find((f) => sameName(f, it))
    const best = same ?? usable.find((f) => similar(f, it.name, user.locale))
    if (!best) return
    it.food = pick(best)
    it.sure = !!same && agrees(it, it.food)
  }
  for (let i = 0; i < search.length; i += 4) await Promise.all(search.slice(i, i + 4).map(lookUp))

  // the foods people picked: only ones they can see, everything else counts as not decided
  const ids = [...new Set(Object.values(choices.items).flatMap((c) => (c.use === 'food' && z.uuid().safeParse(c.id).success ? [c.id] : [])))]
  const picked: Record<string, PickFood> = Object.fromEntries([...fileFoods].flatMap(([key, p]) => [[p.id, p], [`file:${key}`, p]]))
  for (let i = 0; i < ids.length; i += 500)
    for (const f of await db.select().from(foods).where(inArray(foods.id, ids.slice(i, i + 500)))) if (f.status === 'active' || f.createdBy === user.id) picked[f.id] = pick(f)

  return { plan: { recipes: fresh, items, foods: newFoods, lookalikes, have: known, unread: lib.unread, ignored: lib.ignored, energyAs: lib.energyAs }, picked, choices }
}

/** What this plan with these choices creates, for the numbers in the import's record. */
export function outcome(plan: LibraryPlan, choices: LibraryChoices, picked: Record<string, PickFood>) {
  const states = plan.recipes.map((r) => ({ recipe: r, ...recipeState(plan, r, choices, picked) }))
  const complete = states.filter((s) => s.state === 'recipe')
  const rowItems = new Set(complete.flatMap((s) => s.lines.flatMap((l) => (l.state === 'ok' && l.food.id.startsWith('row:') ? [l.food.id.slice(4)] : []))))
  const asFood = states.filter((s) => s.state === 'food').map((s) => s.recipe)
  return { complete, asFood, rowItems: [...rowItems], waiting: states.filter((s) => s.state === 'open').length, foods: plan.foods.length + rowItems.size + asFood.length }
}

/** Writes it, inside the transaction of the import. `prefix`: the source id that marks foods as this import's own. */
export async function applyLibrary(tx: Db, user: User, prefix: string, plan: LibraryPlan, choices: LibraryChoices, picked: Record<string, PickFood>): Promise<Made[]> {
  const out = outcome(plan, choices, picked)
  const row = (n: number, name: string, brand: string | null, basis: NutritionBasis, flags: NutrientFlags = {}) => ({
    source: 'user' as const,
    sourceId: `${prefix}l${n}`,
    name: name.slice(0, 200),
    brand,
    basisUnit: basis.basisUnit,
    nutrients: basis.nutrients,
    nutrientFlags: flags,
    density: basis.density ?? null,
    servings: basis.servings ?? [],
    defaultServingId: basis.defaultServingId ?? null,
    license: LICENSES.user.id,
    attribution: 'Imported from your own file',
    completeness: completeness(basis.nutrients),
    qualityFlags: energyLooksInconsistent(basis.nutrients) ? ['energy_inconsistent'] : [],
    // private: pending with an import's source id is never offered for review
    status: 'pending' as const,
    createdBy: user.id,
    searchText: searchKey(name, brand),
  })
  // [what a line calls it, how a second import finds it, the food]
  const make: { ref: string; made: ['recipe' | 'food', string]; values: ReturnType<typeof row> }[] = []
  for (const f of plan.foods) make.push({ ref: `file:${f.key}`, made: ['food', f.key], values: row(make.length, f.name, f.brand, f.basis) })
  for (const k of out.rowItems) make.push({ ref: `row:${k}`, made: ['food', k], values: row(make.length, plan.items[k].name, plan.items[k].brand, plan.items[k].row!) })
  for (const r of out.asFood) make.push({ ref: `recipe:${r.key}`, made: ['recipe', r.key], values: row(make.length, r.name, null, r.whole!, estimated(r.whole!.nutrients)) })
  const made: Made[] = []
  const idOf = new Map<string, string>()
  for (let i = 0; i < make.length; i += 500) {
    const chunk = make.slice(i, i + 500)
    const rows = await tx.insert(foods).values(chunk.map((m) => m.values)).returning({ id: foods.id, sourceId: foods.sourceId })
    const bySource = new Map(rows.map((r) => [r.sourceId, r.id]))
    for (const m of chunk) {
      const id = bySource.get(m.values.sourceId)!
      idOf.set(m.ref, id)
      made.push([m.made[0], id, m.made[1]])
    }
  }
  for (const { recipe: r, lines } of out.complete) {
    const saved = await insertRecipe(tx, user.id, {
      name: r.name,
      servings: r.portions,
      cookedWeightG: r.cookedWeightG,
      ingredients: lines.flatMap((l) => (l.state === 'ok' ? [{ foodId: idOf.get(l.food.id) ?? l.food.id, amount: l.amount, unit: l.unit }] : [])),
    })
    made.push(['recipe', saved.id, r.key])
  }
  return made
}
