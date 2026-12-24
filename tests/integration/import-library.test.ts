// Own recipes and foods from one file (#163): preview, decide, import, again, undo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { GET as list, POST as upload } from '@/app/api/v1/imports/route'
import { GET as template } from '@/app/api/v1/imports/template/route'
import { DELETE as undo } from '@/app/api/v1/imports/[id]/route'
import { GET as foodSearch, POST as contribute } from '@/app/api/v1/foods/route'
import { GET as oneFood } from '@/app/api/v1/foods/[id]/route'
import { GET as recipeList } from '@/app/api/v1/recipes/route'
import { GET as oneRecipe, PUT as putRecipe } from '@/app/api/v1/recipes/[id]/route'
import { GET as pending } from '@/app/api/v1/admin/contributions/route'
import { POST as addEntry } from '@/app/api/v1/diary/entries/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { diaryEntries, favouriteFoods, foods, recipeIngredients, userServings } from '@/db/schema'
import { LICENSES } from '@/modules/sources/licenses'
import { resetRateLimits } from '@/server/ratelimit'

let h: Awaited<ReturnType<typeof freshDb>>
type Person = Awaited<ReturnType<typeof signUp>>
let admin: Person

const HEAD = 'recipe,portions,cooked_weight_g,name,brand,amount,unit,grams,energy_kcal,protein_g,carbs_g,fat_g\n'
const FILE = `${HEAD}Moon soup,4,1450,"Lentils, raw",,300,g,,,,,
Moon soup,,,Carrot,,3,piece,210,,,,
Moon soup,,,Star spice,,1,tsp,3,,,,
Comet bowl,2,,Rice,,200,g,,700,14,154,1
Comet bowl,,,Glimmer sauce,,30,g,,,,,
Comet bowl,,,,,,,,900,40,160,12
,,,Star spice,,100,g,,290,11,42,8
,,,Moon biscuit,Example,2,piece,50,220,4,30,9
,,,Moon soup,,1,portion,362,350,20,48,8
,,,Only a name,,,,,,,,
`
const send = async (who: Person, csv: string | [string, string][], opts: { preview?: boolean; choices?: unknown } = {}) => {
  resetRateLimits()
  const f = new FormData()
  for (const [name, text] of typeof csv === 'string' ? [['library.csv', csv] as [string, string]] : csv) f.append('files', new File([text], name, { type: 'text/csv' }))
  if (opts.preview) f.append('preview', '1')
  if (opts.choices) f.append('choices', JSON.stringify(opts.choices))
  return call(upload, 'POST', '/x', { cookie: who.cookie, body: f })
}
const mine = async (who: Person, q: string) => (await call(foodSearch, 'GET', `/x?mine=true&q=${encodeURIComponent(q)}`, { cookie: who.cookie })).json.items as { id: string; name: string; [k: string]: unknown }[]
const recipesOf = async (who: Person) => (await call(recipeList, 'GET', '/x', { cookie: who.cookie })).json.items as { id: string; name: string; [k: string]: any }[] // eslint-disable-line @typescript-eslint/no-explicit-any
const runs = async (who: Person) => (await call(list, 'GET', '/x', { cookie: who.cookie })).json.items
const takeBack = (who: Person, id: string) => call(undo, 'DELETE', '/x', { cookie: who.cookie, params: { id } })

beforeAll(async () => {
  h = await freshDb()
  admin = await signUp('admin')
  const add = (name: string, energy: number, servings: (typeof foods.$inferInsert)['servings'] = []) =>
    ({ source: 'usda' as const, sourceId: name, name, basisUnit: 'g' as const, nutrients: { energy, protein: 5, carbohydrate: 10, fat: 1 }, servings, license: LICENSES.usda.id, attribution: 'test', searchText: name.toLowerCase(), status: 'active' as const })
  await h.db.insert(foods).values([
    add('Lentils, raw', 352),
    add('Carrots, raw', 41),
    add('Rice, white, cooked', 130),
    add('Rice, raw', 130),
    add('Glimmer sauce, sweet', 180),
    add('Sardines, canned in moon oil', 200),
    ...Array.from({ length: 70 }, (_, i) => add(`Testfruit number${i}x, raw`, 50 + i)),
  ])
})
afterAll(() => h.close())

describe('importing own recipes and foods', () => {
  let ann: Person
  let ben: Person
  beforeAll(async () => {
    resetRateLimits()
    ann = await signUp('ann')
    ben = await signUp('ben')
  })

  it('the preview says what comes, what is uncertain and what stays out, and writes nothing', async () => {
    const p = await send(ann, FILE, { preview: true })
    expect(p.status).toBe(200)
    const l = p.json.library
    expect(p.json).toMatchObject({ app: 'library', entries: 0, unreadable: [] })
    expect(l.recipes.map((r: { name: string }) => r.name)).toEqual(['Moon soup', 'Comet bowl'])
    expect(l.items['lentils, raw'] ?? l.items[Object.keys(l.items)[0]]).toMatchObject({ sure: true, food: { name: 'Lentils, raw' } })
    const by = (name: string) => (Object.values(l.items) as { name: string }[]).find((i) => i.name === name)
    expect(by('Carrot')).toMatchObject({ sure: true, food: { name: 'Carrots, raw' } })
    expect(by('Star spice')).toMatchObject({ sure: true, food: { id: 'file:star spice' } })
    // the same name, but 350 kcal per 100 g in the file and 130 in the catalogue
    expect(by('Rice')).toMatchObject({ sure: false, row: { nutrients: { energy: 350 } } })
    // only something like it
    expect(by('Glimmer sauce')).toMatchObject({ sure: false, food: { name: 'Glimmer sauce, sweet' }, row: null })
    expect(l.foods.map((f: { name: string }) => f.name)).toEqual(['Star spice', 'Moon biscuit'])
    expect(l.lookalikes).toEqual(['Moon soup'])
    expect(l.unread).toEqual([{ row: 11, name: 'Only a name', reason: 'numbers' }])
    expect(await recipesOf(ann)).toHaveLength(0)
    expect(await runs(ann)).toHaveLength(0)
  })

  it('imports what is certain; the undecided recipe waits instead of coming with gaps', async () => {
    const r = await send(ann, FILE)
    expect(r.status).toBe(201)
    expect(r.json.import.stats).toMatchObject({ recipes: 1, foods: 2, waiting: 1, skipped: 1, entries: 0 })
    const [soup, ...rest] = await recipesOf(ann)
    expect(rest).toHaveLength(0)
    expect(soup).toMatchObject({ name: 'Moon soup', servings: 4, cookedWeightG: 1450 })
    expect(soup.ingredients.map((i: { name: string; amount: number; unit: string }) => [i.name, i.amount, i.unit])).toEqual([['Lentils, raw', 300, 'g'], ['Carrots, raw', 210, 'g'], ['Star spice', 3, 'g']])
    expect(soup.nutrition.total.energy).toBeCloseTo(3 * 352 + 2.1 * 41 + 0.03 * 290, 0)
    const [biscuit] = await mine(ann, 'moon biscuit')
    expect(biscuit).toMatchObject({ brand: 'Example', basisUnit: 'g', nutrients: { energy: 440 }, servings: [{ label: 'piece', quantity: 25 }] })
    // no look-alike of the soup
    expect((await mine(ann, 'moon soup')).map((f) => f.name)).not.toContain('Moon soup')
    // the list of runs does not carry the ids of everything
    expect((await runs(ann))[0].stats.made).toBeUndefined()
  })

  it('nobody else sees the foods, and they are not up for review', async () => {
    expect((await call(foodSearch, 'GET', '/x?q=moon%20biscuit', { cookie: ben.cookie })).json.items.map((f: { name: string }) => f.name)).not.toContain('Moon biscuit')
    const [biscuit] = await mine(ann, 'moon biscuit')
    expect((await call(oneFood, 'GET', '/x', { cookie: ben.cookie, params: { id: biscuit.id } })).status).toBe(404)
    expect((await call(pending, 'GET', '/x', { cookie: admin.cookie })).json.items).toEqual([])
    // and cannot be put into someone else's recipe through the choices
    const csv = `${HEAD}Thief stew,1,,Unknown thing,,100,g,,,,,\n`
    const r = await send(ben, csv, { choices: { items: { 'unknown thing': { use: 'food', id: biscuit.id } } } })
    expect(r.json.import.stats).toMatchObject({ recipes: 0, waiting: 1 })
  })

  it('the same file again brings only what waited, then nothing', async () => {
    const p = (await send(ann, FILE, { preview: true })).json.library
    expect(p.recipes.map((r: { name: string }) => r.name)).toEqual(['Comet bowl'])
    expect(p.foods).toEqual([])
    expect(p.have.sort()).toEqual(['Moon biscuit', 'Moon soup', 'Star spice'])
    const sauce = p.items['glimmer sauce'].food.id
    const choices = { items: { rice: { use: 'row' }, 'glimmer sauce': { use: 'food', id: sauce } } }
    expect((await send(ann, FILE, { choices })).json.import.stats).toMatchObject({ recipes: 1, foods: 1, waiting: 0 })
    const bowl = (await recipesOf(ann)).find((r) => r.name === 'Comet bowl')!
    expect(bowl.nutrition.perServing.energy).toBeCloseTo((700 + 54) / 2, 0)
    expect((await send(ann, FILE, { choices })).json.import.stats).toMatchObject({ recipes: 0, foods: 0, waiting: 0 })
    expect(await recipesOf(ann)).toHaveLength(2)
    expect(await mine(ann, 'rice')).toHaveLength(1)
  })

  it('renamed since: still not imported twice', async () => {
    const soup = (await recipesOf(ann)).find((r) => r.name === 'Moon soup')!
    const body = { name: 'My best soup', servings: 4, cookedWeightG: 1450, ingredients: soup.ingredients.map((i: { foodId: string; amount: number; unit: string }) => ({ foodId: i.foodId, amount: i.amount, unit: i.unit })) }
    expect((await call(putRecipe, 'PUT', '/x', { cookie: ann.cookie, params: { id: soup.id }, body })).status).toBe(200)
    expect((await send(ann, FILE)).json.import.stats).toMatchObject({ recipes: 0, foods: 0 })
  })

  it('undo keeps the changed recipe with its food and takes the rest', async () => {
    const all = await runs(ann)
    const first = all.find((r: { stats: { recipes: number; foods: number } }) => r.stats.recipes === 1 && r.stats.foods === 2)
    expect((await takeBack(ann, first.id)).json).toEqual({ entries: 0, weights: 0, recipes: 0, foods: 1, kept: 2 })
    expect((await recipesOf(ann)).map((r) => r.name).sort()).toEqual(['Comet bowl', 'My best soup'])
    expect(await mine(ann, 'star spice')).toHaveLength(1)
    expect(await mine(ann, 'moon biscuit')).toHaveLength(0)
    // the other import is still there and goes on its own
    const second = all.find((r: { stats: { recipes: number; foods: number } }) => r.stats.recipes === 1 && r.stats.foods === 1)
    expect((await takeBack(ann, second.id)).json).toMatchObject({ recipes: 1, foods: 1, kept: 0 })
    expect((await takeBack(ann, second.id)).json).toEqual({ entries: 0, weights: 0, foods: 0 })
    expect((await recipesOf(ann)).map((r) => r.name)).toEqual(['My best soup'])
  })
})

describe('the harder cases', () => {
  let eve: Person
  beforeAll(async () => {
    resetRateLimits()
    eve = await signUp('eve')
  })

  it('undo leaves the diary as it was', async () => {
    const r = await send(eve, FILE)
    const [biscuit] = await mine(eve, 'moon biscuit')
    const [soup] = await recipesOf(eve)
    const log = (body: object) => call(addEntry, 'POST', '/x', { cookie: eve.cookie, body: { date: '2026-11-02', mealSlot: 'lunch', ...body } })
    expect((await log({ foodId: biscuit.id, amount: 50, unit: 'g' })).status).toBe(201)
    expect((await log({ recipeId: soup.id, amount: 1, unit: 'serving:portion' })).status).toBe(201)
    const before = (await call(day, 'GET', '/x', { cookie: eve.cookie, params: { date: '2026-11-02' } })).json.totals.food.totals
    expect((await takeBack(eve, r.json.import.id)).json).toMatchObject({ recipes: 1, foods: 2, kept: 0 })
    expect((await call(day, 'GET', '/x', { cookie: eve.cookie, params: { date: '2026-11-02' } })).json.totals.food.totals).toEqual(before)
    expect((await h.db.select().from(diaryEntries).where(eq(diaryEntries.userId, eve.id))).map((e) => [e.foodId, e.recipeId])).toEqual([[null, null], [null, null]])
  })

  it('a recipe that cannot be completed can stay as one food with its totals, marked as an estimate', async () => {
    const r = await send(eve, FILE, { choices: { recipes: { 'comet bowl': 'food' } } })
    expect(r.json.import.stats).toMatchObject({ recipes: 1, foods: 3, waiting: 0 })
    const [bowl] = await mine(eve, 'comet bowl')
    expect(bowl).toMatchObject({ basisUnit: 'serving', nutrients: { energy: 450, protein: 20 }, nutrientFlags: { energy: 'estimated', protein: 'estimated' } })
    // it is there now: neither the food nor the recipe comes a second time
    expect((await send(eve, FILE, { preview: true })).json.library).toMatchObject({ recipes: [], foods: [] })
    // without totals there is nothing to keep, and no number is made up
    const none = await send(eve, `${HEAD}Fog pie,2,,Nebula dust,,10,g,,,,,\n`, { choices: { recipes: { 'fog pie': 'food' } } })
    expect(none.json.import.stats).toMatchObject({ recipes: 0, foods: 0, waiting: 1 })
    await takeBack(eve, r.json.import.id)
  })

  it('the look-alike food gives an open recipe its totals, and comes along where another recipe needs it', async () => {
    const csv = `${HEAD}Orbit noodles,2,,Nebula dust,,10,g,,,,,\n,,,Orbit noodles,,1,portion,725,950,40,120,30\n`
    const p = (await send(eve, csv, { preview: true })).json.library
    expect(p).toMatchObject({ lookalikes: ['Orbit noodles'], foods: [], recipes: [{ whole: { basisUnit: 'g', servings: [{ quantity: 725 }] } }] })
    const used = (await send(eve, `${csv}Orbit bake,1,,Orbit noodles,,200,g,,,,,\n`, { preview: true })).json.library
    expect(used.lookalikes).toEqual([])
    expect(used.foods).toHaveLength(1)
  })

  it('own foods come before the catalogue; two of the same name are for the person to tell apart', async () => {
    const make = (brand: string | null, energy: number) => call(contribute, 'POST', '/x', { cookie: eve.cookie, body: { name: 'Lentils, raw', brand, basisUnit: 'g', nutrients: { energy } } })
    const csv = `${HEAD}Quick pan,1,,"Lentils, raw",,100,g,,,,,\n`
    const item = async () => Object.values((await send(eve, csv, { preview: true })).json.library.items)[0]
    const a = (await make('Acme', 300)).json.food
    expect(await item()).toMatchObject({ sure: true, food: { id: a.id } })
    await make('Other', 310)
    expect(await item()).toMatchObject({ sure: false })
  })

  it('an amount without a weight is asked for, and a line can be left out', async () => {
    const csv = `${HEAD}Pan,1,,Carrot,,2,,,,,,\nPan,,,"Rice, raw",,,,,,,,\n`
    expect((await send(eve, csv)).json.import.stats).toMatchObject({ recipes: 0, waiting: 1 })
    const r = await send(eve, csv, { choices: { lines: { '0:2': { amount: 140, unit: 'g' }, '0:3': 'out' } } })
    expect(r.json.import.stats).toMatchObject({ recipes: 1, waiting: 0 })
    expect((await recipesOf(eve)).find((x) => x.name === 'Pan')!.ingredients).toMatchObject([{ name: 'Carrots, raw', amount: 140, unit: 'g' }])
  })

  it('a recipe with 70 ingredients comes over whole and can be edited', async () => {
    const csv = HEAD + Array.from({ length: 70 }, (_, i) => `Big pot,8,,Testfruit number${i}x,,${10 + i},g,,,,,`).join('\n')
    const r = await send(eve, csv)
    expect(r.json.import.stats).toMatchObject({ recipes: 1, waiting: 0 })
    const id = (await recipesOf(eve)).find((x) => x.name === 'Big pot')!.id
    const big = (await call(oneRecipe, 'GET', '/x', { cookie: eve.cookie, params: { id } })).json.recipe
    expect(big.ingredients).toHaveLength(70)
    expect(big.ingredients[69]).toMatchObject({ name: 'Testfruit number69x, raw', amount: 79 })
    const body = { name: 'Big pot', servings: 8, ingredients: big.ingredients.map((i: { foodId: string; amount: number; unit: string }) => ({ foodId: i.foodId, amount: i.amount, unit: i.unit })) }
    expect((await call(putRecipe, 'PUT', '/x', { cookie: eve.cookie, params: { id }, body })).status).toBe(200)
  })

  it('300 foods, 240 of them only a name', async () => {
    const csv = HEAD + Array.from({ length: 300 }, (_, i) => (i < 60 ? `,,,Star snack ${i}q,,1,portion,${50 + i},${100 + i},5,10,3` : `,,,Star snack ${i}q,,,,,,,,`)).join('\n')
    const p = (await send(eve, csv, { preview: true })).json.library
    expect([p.unread.length, p.more]).toEqual([200, 40])
    const r = await send(eve, csv)
    expect(r.json.import.stats).toMatchObject({ foods: 60, skipped: 240 })
    expect((await send(eve, csv)).json.import.stats).toMatchObject({ foods: 0 })
    expect((await takeBack(eve, r.json.import.id)).json).toMatchObject({ foods: 60, kept: 0 })
    const all = await send(eve, HEAD + Array.from({ length: 300 }, (_, i) => `,,,Star dish ${i}q,,100,g,,${100 + i},5,10,3`).join('\n'))
    expect(all.json.import.stats).toMatchObject({ foods: 300 })
  })

  it('does not offer a food that only has the ingredient in it', async () => {
    const p = (await send(eve, `${HEAD}Pan two,1,,Moon oil,,10,g,,,,,\n`, { preview: true })).json.library
    expect(p.items['moon oil']).toMatchObject({ sure: false, food: null })
  })

  it('goes together with a diary file, and refuses choices it cannot read', async () => {
    const diary = 'Date,Meal,Name,Calories\n2026-11-05,Lunch,Toast,200\n'
    const r = await send(eve, [['diary.csv', diary], ['library.csv', `${HEAD},,,Side dish,,100,g,,80,,,\n`]])
    expect(r.json.import.stats).toMatchObject({ entries: 1, foods: 1, recipes: 0 })
    expect((await takeBack(eve, r.json.import.id)).json).toMatchObject({ entries: 1, foods: 1 })
    expect((await send(eve, FILE, { choices: { items: { a: { use: 'magic' } } } })).status).toBe(400)
  })

  it('the template downloads and goes through its own import', async () => {
    const f = await call(template, 'GET', '/x', { cookie: eve.cookie })
    expect(f.headers.get('content-disposition')).toContain('opennutrition-library.csv')
    const p = (await send(eve, f.json, { preview: true })).json.library
    expect(p.unread).toEqual([])
    expect(p.foods).toHaveLength(4)
    expect((await call(template, 'GET', '/x')).status).toBe(401)
  })
})

describe('what a second look found', () => {
  let kim: Person
  beforeAll(async () => {
    resetRateLimits()
    kim = await signUp('kim')
  })
  const preview = async (csv: string) => (await send(kim, csv, { preview: true })).json.library

  it('rows of one name with different numbers become two foods, each with its own numbers', async () => {
    const csv = `${HEAD}Dry pan,1,,Orbit grain,,100,g,,350,,,\nWet pan,1,,Orbit grain,,100,g,,130,,,\n`
    const p = await preview(csv)
    const keys = Object.keys(p.items)
    expect(keys).toHaveLength(2)
    const r = await send(kim, csv, { choices: { items: Object.fromEntries(keys.map((k) => [k, { use: 'row' }])) } })
    expect(r.json.import.stats).toMatchObject({ recipes: 2, foods: 2 })
    const energy = Object.fromEntries((await recipesOf(kim)).map((x) => [x.name, x.nutrition.total.energy]))
    expect(energy).toEqual({ 'Dry pan': 350, 'Wet pan': 130 })
    // next time the numbers say which of the two it is
    const again = await preview(`${HEAD}Third pan,1,,Orbit grain,,50,g,,65,,,\n`)
    expect(Object.values(again.items)).toMatchObject([{ sure: true, food: { basis: { nutrients: { energy: 130 } } } }])
    await takeBack(kim, r.json.import.id)
  })

  it('an own food with other numbers than the row is not certain', async () => {
    const p = await preview(`${HEAD}Pan,1,,Comet rice,,100,g,,350,,,\n,,,Comet rice,,100,g,,130,,,\n`)
    expect(Object.values(p.items)).toMatchObject([{ sure: false, food: { id: 'file:comet rice' }, row: { nutrients: { energy: 350 } } }])
  })

  it('names that differ by an accent are offered, not taken', async () => {
    const p = await preview(`${HEAD}Pan,1,,Pate,,100,g,,,,,\n,,,Pâté,,100,g,,300,,,\n`)
    expect(p.items.pate).toMatchObject({ sure: false, food: { name: 'Pâté' } })
  })

  it('an ingredient called constructor comes over', async () => {
    const r = await send(kim, `${HEAD}Pun pie,1,,constructor,,100,g,,,,,\nPun pie,,,Carrot,,100,g,,,,,\n,,,constructor,,100,g,,120,,,\n`)
    expect(r.json.import.stats).toMatchObject({ recipes: 1, foods: 1, waiting: 0 })
    expect((await recipesOf(kim))[0].ingredients.map((i: { name: string }) => i.name)).toEqual(['constructor', 'Carrots, raw'])
    await takeBack(kim, r.json.import.id)
  })

  it('undo keeps foods marked as a favourite or given a portion', async () => {
    const r = await send(kim, HEAD + ['Star fav', 'Star portion', 'Star plain'].map((n) => `,,,${n},,100,g,,120,,,`).join('\n'))
    const [fav] = await mine(kim, 'star fav')
    const [portion] = await mine(kim, 'star portion')
    await h.db.insert(favouriteFoods).values({ userId: kim.id, foodId: fav.id })
    await h.db.insert(userServings).values({ userId: kim.id, foodId: portion.id, label: 'bowl', quantity: 80, unit: 'g' })
    expect((await takeBack(kim, r.json.import.id)).json).toMatchObject({ foods: 1, kept: 2 })
    expect((await h.db.select().from(foods).where(eq(foods.createdBy, kim.id))).map((f) => f.name).sort()).toEqual(['Star fav', 'Star portion'])
  })

  it('a long list of unreadable rows is counted, not sent', async () => {
    const p = await preview(HEAD + Array.from({ length: 1000 }, (_, i) => `,,,Star ${i},,,,,,,,`).join('\n'))
    expect(p.unread).toHaveLength(200)
    expect(p.more).toBe(800)
  })

  it('refuses more unknown ingredients than one request can look up, and more rows than it reads', async () => {
    const many = await send(kim, HEAD + Array.from({ length: 501 }, (_, i) => `R${i % 5},1,,Nebula ${i},,1,g,,,,,`).join('\n'), { preview: true })
    expect([many.status, many.json.error.code]).toEqual([413, 'too_many_rows'])
    const rows = await send(kim, `${HEAD}${',,,A,,100,g,,50,,,\n'.repeat(50_002)}`, { preview: true })
    expect([rows.status, rows.json.error.code]).toEqual([413, 'too_many_rows'])
  })

  it('says which columns are not used and which chosen file cannot be read', async () => {
    const p = (await send(kim, [['a.csv', 'name,amount,unit,kcal,mood\nA,100,g,50,good\n'], ['b.csv', 'x,y\n1,2\n']], { preview: true })).json
    expect(p.library.ignored).toEqual(['mood'])
    expect(p.unreadable).toEqual(['b.csv'])
  })

  it('ingredients and kept ones together stay under the limit of a recipe', async () => {
    const [carrot] = await h.db.select().from(foods).where(eq(foods.name, 'Carrots, raw'))
    await send(kim, `${HEAD}Limit pot,1,,Carrot,,100,g,,,,,\n`)
    const pot = (await recipesOf(kim)).find((x) => x.name === 'Limit pot')!
    const [ing] = await h.db.select().from(recipeIngredients).where(eq(recipeIngredients.recipeId, pot.id))
    const put = (n: number) => call(putRecipe, 'PUT', '/x', { cookie: kim.cookie, params: { id: pot.id }, body: { name: 'Limit pot', servings: 1, ingredients: Array.from({ length: n }, () => ({ foodId: carrot.id, amount: 1, unit: 'g' })), keep: [ing.id] } })
    expect((await put(200)).status).toBe(400)
    expect((await put(199)).status).toBe(200)
  })
})

describe('coming back with the same answers', () => {
  let lou: Person
  beforeAll(async () => {
    resetRateLimits()
    lou = await signUp('lou')
  })
  it('an answer that names a food of the file finds it after the first import', async () => {
    const csv = `${HEAD}First pan,1,,Nebula salt,,100,g,,,,,\nSecond pan,1,,Nebula salt,,50,g,,,,,\nSecond pan,,,Fog root,,10,g,,,,,\n,,,Nebula salt,,100,g,,120,,,\n`
    const items = { 'nebula salt': { use: 'food', id: 'file:nebula salt' } }
    expect((await send(lou, csv, { choices: { items } })).json.import.stats).toMatchObject({ recipes: 1, foods: 1, waiting: 1 })
    expect((await send(lou, csv, { choices: { items: { ...items, 'fog root': { use: 'out' } } } })).json.import.stats).toMatchObject({ recipes: 1, foods: 0, waiting: 0 })
    expect(await recipesOf(lou)).toHaveLength(2)
  })
  it("the file's numbers become one food, not one per visit", async () => {
    const csv = `${HEAD}Third pan,1,,Comet dust,,100,g,,300,,,\nFourth pan,1,,Comet dust,,50,g,,150,,,\nFourth pan,,,Fog root,,10,g,,,,,\n`
    const items = { 'comet dust': { use: 'row' } }
    expect((await send(lou, csv, { choices: { items } })).json.import.stats).toMatchObject({ recipes: 1, foods: 1, waiting: 1 })
    expect((await send(lou, csv, { choices: { items: { ...items, 'fog root': { use: 'out' } } } })).json.import.stats).toMatchObject({ recipes: 1, foods: 0, waiting: 0 })
    expect((await mine(lou, 'comet dust')).filter((f) => f.name === 'Comet dust')).toHaveLength(1)
  })
  it('an own food whose name the row has is offered before the row', async () => {
    const p = (await send(lou, `${HEAD}Fifth pan,1,,Comet dust,,100,g,,80,,,\n`, { preview: true })).json.library
    expect(p.items['comet dust']).toMatchObject({ sure: false, named: true, food: { name: 'Comet dust' } })
    // whole numbers of a pinch do not contradict it
    const q = (await send(lou, `${HEAD}Sixth pan,1,,Comet dust,,1,g,,4,1,1,0\n`, { preview: true })).json.library
    expect(q.items['comet dust']).toMatchObject({ sure: true })
  })
})
