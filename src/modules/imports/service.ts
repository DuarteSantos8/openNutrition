// Bringing a history over from another app: parse, show what would happen, then write diary entries,
// weigh-ins and own foods tagged with the import, so one tap takes the whole import back out again.
import { and, desc, eq, gte, isNotNull, like, lte } from 'drizzle-orm'
import type { Db } from '@/db'
import { bodyWeights, diaryEntries, foods, userImports, users, type FoodSnapshot } from '@/db/schema'
import { appName, mapMeal, readExport, type FoodRow, type ImportApp, type OwnFoodRow, type Parsed, type WeightRow } from '@/lib/import/parse'
import { energyLooksInconsistent } from '@/lib/nutrients/calc'
import { completeness } from '@/lib/nutrients/registry'
import { searchKey } from '@/modules/foods/text'
import { LICENSES } from '@/modules/sources/licenses'
import { HttpError } from '@/server/http'
import type { User } from '@/server/session'

export const MAX_FILES = 8
export const MAX_FILE_BYTES = 15 * 1024 * 1024
export const MAX_ROWS = 50_000

/** Own foods an import adds carry this source id prefix: private to their owner, out of the review queue, and undone with the import. */
export const importedFoodPrefix = (importId: string) => `import:${importId}:`

export interface ImportFile {
  name: string
  text: string
}

function parseAll(files: ImportFile[]) {
  const parsed: (Parsed & { file: string })[] = []
  const unreadable: string[] = []
  for (const f of files) {
    const p = readExport(f.text, f.name)
    if (p) parsed.push({ ...p, file: f.name })
    else unreadable.push(f.name)
  }
  const foodRows = parsed.flatMap((p) => p.foods)
  const weights = parsed.flatMap((p) => p.weights)
  const ownFoods = parsed.flatMap((p) => p.ownFoods)
  if (foodRows.length + weights.length + ownFoods.length > MAX_ROWS) throw new HttpError(413, 'too_many_rows', `At most ${MAX_ROWS} rows per import`)
  const app: ImportApp = parsed.find((p) => p.kind === 'food')?.app ?? parsed[0]?.app ?? 'generic'
  const goalKg = parsed.findLast((p) => p.goalKg !== null)?.goalKg ?? null
  return { parsed, unreadable, foods: foodRows, weights, ownFoods, app, goalKg }
}

const range = (dates: string[]) => (dates.length ? { from: dates.reduce((a, b) => (a < b ? a : b)), to: dates.reduce((a, b) => (a > b ? a : b)) } : { from: null, to: null })
// day, name and energy; JSON so that no name can be read as another key
const key = (date: string, name: string, energy: number | undefined) => JSON.stringify([date, name, Math.round(energy ?? -1)])
const foodKey = (f: { name: string; brand: string | null; basisUnit: string; nutrients: { energy?: number } }) => `${searchKey(f.name, f.brand)}|${f.basisUnit}|${Math.round(f.nutrients.energy ?? -1)}`

/** The goal weight comes over only when there is none yet: the person's own (or openGym's) wins. */
const goalToSet = (user: User, goalKg: number | null) => (goalKg !== null && !user.settings.targetWeightKg ? goalKg : null)

/** What an import would do, without writing anything. */
export async function previewImport(db: Db, user: User, files: ImportFile[]) {
  const { parsed, unreadable, foods: foodRows, weights, ownFoods, app, goalKg } = parseAll(files)
  const { newFoods, newWeights, newOwn } = await notYetThere(db, user.id, foodRows, weights, ownFoods)
  return {
    app,
    appName: appName(app),
    files: parsed.map((p) => ({ name: p.file, app: p.app, kind: p.kind, rows: p.kind === 'food' ? p.foods.length : p.kind === 'weight' ? p.weights.length : p.ownFoods.length, skipped: p.skipped, columns: p.columns })),
    unreadable,
    entries: newFoods.length,
    weights: newWeights.length,
    foods: newOwn.length,
    goalKg: goalToSet(user, goalKg),
    duplicates: foodRows.length - newFoods.length + weights.length - newWeights.length + ownFoods.length - newOwn.length,
    days: new Set(newFoods.map((f) => f.date)).size,
    ...range([...newFoods.map((f) => f.date), ...newWeights.map((w) => w.date)]),
    sample: newFoods.slice(0, 5).map((f) => ({ date: f.date, meal: mapMeal(f.meal, user.settings.mealSlots), name: f.name, energy: f.nutrients.energy })),
  }
}

/**
 * Rows already imported before (same day, name and energy), days that have a weigh-in and own foods imported before stay
 * out. Rows count one for one: a file with the same food twice in a day (bread at lunch and at dinner) brings in two
 * entries, and the same file again brings in none.
 */
async function notYetThere(db: Db, userId: string, foodRows: FoodRow[], weights: WeightRow[], ownFoods: OwnFoodRow[]) {
  const seenOwn = new Set(
    ownFoods.length
      ? (await db.select({ name: foods.name, brand: foods.brand, basisUnit: foods.basisUnit, nutrients: foods.nutrients }).from(foods).where(and(eq(foods.createdBy, userId), eq(foods.source, 'user'), like(foods.sourceId, 'import:%')))).map(foodKey)
      : [],
  )
  const newOwn = ownFoods.filter((f) => {
    const k = foodKey(f)
    if (seenOwn.has(k)) return false
    seenOwn.add(k)
    return true
  })
  const r = range([...foodRows.map((f) => f.date), ...weights.map((w) => w.date)])
  if (!r.from || !r.to) return { newFoods: foodRows, newWeights: weights, newOwn }
  const existing = await db
    .select({ date: diaryEntries.date, name: diaryEntries.name, nutrients: diaryEntries.nutrients })
    .from(diaryEntries)
    .where(and(eq(diaryEntries.userId, userId), isNotNull(diaryEntries.importId), gte(diaryEntries.date, r.from), lte(diaryEntries.date, r.to)))
  // counted, not a set: the same food twice on one day (a shake at breakfast and at dinner) is two
  // meals, so a row is only a duplicate while earlier imports still hold an entry like it
  const left = new Map<string, number>()
  for (const e of existing) {
    const k = key(e.date, e.name, e.nutrients.energy)
    left.set(k, (left.get(k) ?? 0) + 1)
  }
  const newFoods = foodRows.filter((f) => {
    const k = key(f.date, f.name, f.nutrients.energy)
    const n = left.get(k) ?? 0
    if (n === 0) return true
    left.set(k, n - 1)
    return false
  })
  const have = new Set((await db.select({ date: bodyWeights.date }).from(bodyWeights).where(and(eq(bodyWeights.userId, userId), gte(bodyWeights.date, r.from), lte(bodyWeights.date, r.to)))).map((w) => w.date))
  const newWeights = weights.filter((w) => {
    if (have.has(w.date)) return false
    have.add(w.date)
    return true
  })
  return { newFoods, newWeights, newOwn }
}

export async function runImport(db: Db, user: User, files: ImportFile[]) {
  const { parsed, foods: foodRows, weights, ownFoods, app, goalKg } = parseAll(files)
  if (!parsed.length) throw new HttpError(400, 'unreadable', 'None of these files looks like a food or weight export')
  const { newFoods, newWeights, newOwn } = await notYetThere(db, user.id, foodRows, weights, ownFoods)
  const goal = goalToSet(user, goalKg)
  const stats = {
    entries: newFoods.length,
    weights: newWeights.length,
    foods: newOwn.length,
    goalKg: goal,
    days: new Set(newFoods.map((f) => f.date)).size,
    skipped: parsed.reduce((a, p) => a + p.skipped, 0),
    duplicates: foodRows.length - newFoods.length + weights.length - newWeights.length + ownFoods.length - newOwn.length,
    ...range([...newFoods.map((f) => f.date), ...newWeights.map((w) => w.date)]),
  }
  const attribution = `Imported from ${appName(app)}`
  // all or nothing: a file that fails half way leaves no partial import behind
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    const [run] = await tx.insert(userImports).values({ userId: user.id, app, fileNames: parsed.map((p) => p.file.slice(0, 120)), stats }).returning()
    for (let i = 0; i < newFoods.length; i += 500) {
      const chunk = newFoods.slice(i, i + 500)
      await tx.insert(diaryEntries).values(
        chunk.map((f) => {
          const snapshot: FoodSnapshot = {
            foodId: null, recipeId: null, source: `import:${app}`, sourceId: null, name: f.name, brand: null, basisUnit: 'serving', nutrients: f.nutrients, flags: {}, density: null,
            servings: [{ id: 'entry', label: f.amount ?? 'entry', quantity: 1, unit: 'serving' }], defaultServingId: 'entry', packageQuantity: null, license: null, attribution, capturedFrom: null,
          }
          return { userId: user.id, date: f.date, mealSlot: mapMeal(f.meal, user.settings.mealSlots), sourceKind: 'import' as const, name: f.name, amount: 1, unit: 'serving:entry', nutrients: f.nutrients, nutrientFlags: {}, snapshot, note: f.amount, importId: run.id }
        }),
      )
    }
    for (let i = 0; i < newWeights.length; i += 500) {
      await tx.insert(bodyWeights).values(newWeights.slice(i, i + 500).map((w) => ({ userId: user.id, date: w.date, weightKg: w.kg, importId: run.id })))
    }
    // own foods and recipes: private to this person (pending, never offered for review), found under "Mine"
    for (let i = 0; i < newOwn.length; i += 500) {
      await tx.insert(foods).values(
        newOwn.slice(i, i + 500).map((f, j) => ({
          source: 'user' as const,
          sourceId: `${importedFoodPrefix(run.id)}${i + j}`,
          name: f.name,
          brand: f.brand,
          basisUnit: f.basisUnit,
          nutrients: f.nutrients,
          nutrientFlags: {},
          servings: f.basisUnit === 'serving' ? [{ id: 's1', label: 'portion', quantity: 1, unit: 'serving' as const }] : [],
          defaultServingId: f.basisUnit === 'serving' ? 's1' : null,
          license: LICENSES.user.id,
          attribution,
          completeness: completeness(f.nutrients),
          qualityFlags: energyLooksInconsistent(f.nutrients) ? ['energy_inconsistent'] : [],
          status: 'pending' as const,
          createdBy: user.id,
          searchText: searchKey(f.name, f.brand),
        })),
      )
    }
    if (goal !== null) await tx.update(users).set({ settings: { ...user.settings, targetWeightKg: goal, targetWeightSource: 'manual' } }).where(eq(users.id, user.id))
    return run
  })
}

export async function listImports(db: Db, userId: string) {
  return db.select().from(userImports).where(eq(userImports.userId, userId)).orderBy(desc(userImports.createdAt)).limit(20)
}

/** Takes everything one import added back out: entries, weigh-ins and own foods alike. */
export async function undoImport(db: Db, userId: string, id: string) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw new HttpError(404, 'not_found', 'Import not found')
  const [run] = await db.select().from(userImports).where(and(eq(userImports.id, id), eq(userImports.userId, userId))).limit(1)
  if (!run) throw new HttpError(404, 'not_found', 'Import not found')
  if (run.undoneAt) return { entries: 0, weights: 0, foods: 0 }
  return db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    const e = await tx.delete(diaryEntries).where(and(eq(diaryEntries.userId, userId), eq(diaryEntries.importId, id))).returning({ id: diaryEntries.id })
    const w = await tx.delete(bodyWeights).where(and(eq(bodyWeights.userId, userId), eq(bodyWeights.importId, id))).returning({ id: bodyWeights.id })
    const fo = await tx.delete(foods).where(and(eq(foods.createdBy, userId), eq(foods.source, 'user'), like(foods.sourceId, `${importedFoodPrefix(id)}%`))).returning({ id: foods.id })
    await tx.update(userImports).set({ undoneAt: new Date() }).where(eq(userImports.id, id))
    return { entries: e.length, weights: w.length, foods: fo.length }
  })
}

/** Reads uploaded files from a form: size and count checked before anything is parsed. */
export async function filesFromForm(form: FormData): Promise<ImportFile[]> {
  const files = form.getAll('files').filter((f): f is File => typeof f === 'object' && 'text' in f)
  if (!files.length) throw new HttpError(400, 'no_files', 'Choose one or more CSV files')
  if (files.length > MAX_FILES) throw new HttpError(400, 'too_many_files', `At most ${MAX_FILES} files at once`)
  for (const f of files) if (f.size > MAX_FILE_BYTES) throw new HttpError(413, 'file_too_large', `${f.name} is larger than 15 MB`)
  return Promise.all(files.map(async (f) => ({ name: f.name, text: await f.text() })))
}
