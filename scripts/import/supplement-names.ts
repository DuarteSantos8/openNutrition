// Apply the reviewed supplement translations in seed/supplement-names-zh.json.
// Idempotent; the English source names are never changed. Run it after the DSLD import or the seed:
//
//   npm run import:supplement-names -- [path]
//
// A translation is stored in the row's `names` map and its search key is appended to search_text,
// so a search in that language finds the product. Ingredient rows get the same `names` map.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { and, eq } from 'drizzle-orm'
import { supplementIngredients, supplements } from '../../src/db/schema'
import { mergeNames, supplementSearchText, type NameMap } from '../../src/lib/supplements/translation'
import { args, openDb } from './lib'

interface Source {
  supplements?: Record<string, NameMap>
  ingredients?: Record<string, NameMap>
}

const { positional } = args()
const file = positional[0] ?? path.join(process.cwd(), 'seed/supplement-names-zh.json')
const source = JSON.parse(await readFile(file, 'utf8')) as Source
const { db, close } = await openDb()
let products = 0
let ingredients = 0
const affected = new Set<string>()
try {
  for (const [sourceId, incoming] of Object.entries(source.supplements ?? {})) {
    const [row] = await db
      .select({ id: supplements.id, names: supplements.names })
      .from(supplements)
      .where(and(eq(supplements.source, 'dsld'), eq(supplements.sourceId, sourceId)))
      .limit(1)
    if (!row) continue
    await db.update(supplements).set({ names: mergeNames(row.names, incoming), updatedAt: new Date() }).where(eq(supplements.id, row.id))
    affected.add(row.id)
    products++
  }
  for (const [key, incoming] of Object.entries(source.ingredients ?? {})) {
    const byName = await db.select({ id: supplementIngredients.id, supplementId: supplementIngredients.supplementId, names: supplementIngredients.names }).from(supplementIngredients).where(eq(supplementIngredients.name, key))
    for (const row of byName) {
      await db.update(supplementIngredients).set({ names: mergeNames(row.names, incoming) }).where(eq(supplementIngredients.id, row.id))
      affected.add(row.supplementId)
      ingredients++
    }
    const byForm = await db.select({ id: supplementIngredients.id, supplementId: supplementIngredients.supplementId, formNames: supplementIngredients.formNames }).from(supplementIngredients).where(eq(supplementIngredients.form, key))
    for (const row of byForm) {
      await db.update(supplementIngredients).set({ formNames: mergeNames(row.formNames, incoming) }).where(eq(supplementIngredients.id, row.id))
      affected.add(row.supplementId)
      ingredients++
    }
  }
  // rebuild every affected product's key from its current rows (product + ingredient names, source + translated)
  for (const id of affected) {
    const [s] = await db.select({ name: supplements.name, brand: supplements.brand, names: supplements.names }).from(supplements).where(eq(supplements.id, id)).limit(1)
    if (!s) continue
    const ings = await db
      .select({ name: supplementIngredients.name, form: supplementIngredients.form, names: supplementIngredients.names, formNames: supplementIngredients.formNames })
      .from(supplementIngredients)
      .where(eq(supplementIngredients.supplementId, id))
    await db.update(supplements).set({ searchText: supplementSearchText(s.name, s.brand, s.names, ings), updatedAt: new Date() }).where(eq(supplements.id, id))
  }
  console.log(`supplement translations from ${file}: ${products} products, ${ingredients} ingredient rows`)
} finally {
  await close()
}
