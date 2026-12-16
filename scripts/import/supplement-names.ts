// Apply the reviewed supplement translations in seed/supplement-names-zh.json.
// Idempotent; the English source names are never changed. Run it after the DSLD import or the seed:
//
//   npm run import:supplement-names -- [path] [--strict]
//
// A translation is stored in the row's `names` map and its search key is appended to search_text,
// so a search in that language finds the product. Ingredient rows get the same `names` map.
// With --strict the command exits with status 1 when any key does not match a catalogue row.
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { applyNameFile, parseNameFile } from '../../src/lib/supplements/name-file'
import { args, finishRun, openDb, startRun } from './lib'

const { positional, flags } = args()
const file = positional[0] ?? path.join(process.cwd(), 'seed/supplement-names-zh.json')
const parsed = parseNameFile(JSON.parse(await readFile(file, 'utf8')))
const { db, close } = await openDb()
let run: number | undefined
try {
  run = await startRun(db, 'supplement-names', file, null)
  const stats = await applyNameFile(db, parsed)
  await finishRun(db, run, {
    products: stats.products,
    ingredients: stats.ingredients,
    unmatchedProducts: stats.unmatchedProducts.length,
    unmatchedIngredients: stats.unmatchedIngredients.length,
  })
  console.log(`supplement translations from ${file}: ${stats.products} products, ${stats.ingredients} ingredient rows`)
  if (stats.unmatchedProducts.length) console.log('unmatched products:', stats.unmatchedProducts.join(', '))
  if (stats.unmatchedIngredients.length) console.log('unmatched ingredients:', stats.unmatchedIngredients.join(', '))
  if (flags.strict === 'true' && (stats.unmatchedProducts.length || stats.unmatchedIngredients.length)) process.exitCode = 1
} catch (e) {
  if (run !== undefined) await finishRun(db, run, {}, String(e))
  throw e
} finally {
  await close()
}
