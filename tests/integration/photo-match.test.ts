import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { freshDb, signUp } from '../helpers'
import { resetRateLimits } from '@/server/ratelimit'
import { contributeFood, upsertFoods } from '@/modules/foods/service'
import { sameFood, sameInGerman } from '@/modules/ai/labelMatch'
import { matchCandidate } from '@/modules/ai/service'
import type { NormalizedFood } from '@/modules/sources/types'

let h: Awaited<ReturnType<typeof freshDb>>
let user: Awaited<ReturnType<typeof signUp>>

const food = (sourceId: string, name: string, energy: number): NormalizedFood => ({
  source: 'usda', sourceId, name, brand: null, category: null, barcode: null, barcodeAliases: [], basisUnit: 'g',
  nutrients: { energy }, nutrientFlags: {}, density: null, servings: [], defaultServingId: null, packageQuantity: null, packageUnit: null,
  ingredientsText: null, imageUrl: null, imageLicense: null, license: 'CC0-1.0', attribution: 'USDA', sourceUrl: null, language: 'en',
  qualityFlags: [], sourceUpdatedAt: null,
})

// names as they appear in USDA Foundation, where a photo's cooked rice has no cooked entry
const CATALOGUE = [
  food('rice-raw', 'Rice, white, long grain, unenriched, raw', 365),
  food('rice-plain', 'white rice, long grain, unenriched', 360),
  food('rice-flour', 'Flour, rice, white, unenriched', 366),
  food('grapefruit', 'Grapefruit juice, white, canned or bottled, unsweetened', 39),
  food('broccoli-raw', 'Broccoli, raw', 34),
  food('chicken-raw', 'Chicken, breast, boneless, skinless, raw', 120),
  food('chicken-cooked', 'Chicken, broiler or fryers, breast, skinless, boneless, meat only, cooked, braised', 165),
  food('lentils-dry', 'Lentils, dry', 352),
  food('oats', 'Oats, whole grain, rolled, old fashioned', 379),
  food('chickpeas-canned', 'Chickpeas, canned, drained', 139),
]

const names = async (name: string, searchTerms: string[] = []) => (await matchCandidate(h.db, user.id, { name, searchTerms })).map((f) => f.name)

beforeAll(async () => {
  h = await freshDb()
  user = await signUp('matcher')
  await upsertFoods(h.db, CATALOGUE)
})
afterAll(() => h.close())

describe('photo matches', () => {
  it('never offers dry rice or rice flour for the cooked rice on a plate', async () => {
    expect(await names('cooked white rice', ['steamed rice', 'white rice'])).toEqual([])
    expect(await names('white rice')).toEqual([])
  })

  it('offers a cooked staple once the catalogue has one', async () => {
    await upsertFoods(h.db, [food('rice-cooked', 'Rice, white, long-grain, regular, enriched, cooked', 130)])
    expect(await names('cooked white rice', ['white rice'])).toEqual(['Rice, white, long-grain, regular, enriched, cooked'])
  })

  it('a dry word among the search terms does not put dry rice first', async () => {
    expect((await names('cooked white rice', ['raw white rice', 'white rice']))[0]).toMatch(/cooked$/)
  })

  it('still offers dry rice when the model says the rice is dry', async () => {
    expect(await names('uncooked white rice')).toContain('Rice, white, long grain, unenriched, raw')
  })

  it('a shared colour or cooking word alone does not make a match', async () => {
    expect(await names('cooked white rice')).not.toContain('Grapefruit juice, white, canned or bottled, unsweetened')
    expect(await names('grilled pork slices', ['stir-fried pork'])).toEqual([])
  })

  it('puts the cooked entry first for cooked food, the raw one for raw food', async () => {
    expect((await names('grilled chicken breast', ['chicken breast']))[0]).toMatch(/cooked/)
    expect((await names('raw chicken breast', ['chicken breast']))[0]).toMatch(/raw$/)
  })

  it('keeps a raw vegetable as the match for a cooked one', async () => {
    expect(await names('stir-fried broccoli', ['broccoli'])).toEqual(['Broccoli, raw'])
  })

  it('a staple among the search terms does not make the food a staple', async () => {
    expect(await names('rolled oats', ['oats rolled', 'oatmeal'])).toEqual(['Oats, whole grain, rolled, old fashioned'])
  })

  it('a canned staple is ready to eat, not dry', async () => {
    expect(await names('chickpeas', ['canned chickpeas'])).toEqual(['Chickpeas, canned, drained'])
  })

  it('cooked lentils are not matched to dry lentils', async () => {
    expect(await names('lentils')).toEqual([])
  })
})

describe('foods whose main name is not English (#155)', () => {
  const lentils = { name: 'green lentils cooked', label: 'Lentilles vertes cuites', searchTerms: ['lentils boiled'] }
  const chicken = { name: 'chicken breast', label: 'Blanc de poulet', searchTerms: ['chicken breast fried'] }
  const match = async (c: typeof lentils, locale?: string) => (await matchCandidate(h.db, user.id, c, { locale })).map((f) => f.name)

  beforeAll(async () => {
    await upsertFoods(h.db, [
      { ...food('fr-lentils', 'Lentille verte, cuite', 127), source: 'csv', language: 'fr' },
      { ...food('fr-lentils-dry', 'Lentille verte, sèche', 337), source: 'csv', language: 'fr' },
      { ...food('fr-rice', 'Riz blanc, cuit', 130), source: 'csv', language: 'fr' },
      { ...food('ch-chicken', 'Pouletbrust, gebraten', 150), source: 'swiss', language: 'de', names: { en: 'Chicken breast, fried', fr: 'Blanc de poulet, sauté' } },
    ] as NormalizedFood[])
  })

  it('finds a food of a French table by its French name, and never its dry form', async () => {
    expect(await match(lentils)).toEqual(['Lentille verte, cuite'])
    expect(await match(lentils, 'fr')).toEqual(['Lentille verte, cuite'])
  })
  it('compares the English terms with all names of a record', async () => {
    expect(await match(chicken)).toContain('Pouletbrust, gebraten')
    expect(await match({ ...chicken, label: 'chicken breast' }, 'en')).toContain('Pouletbrust, gebraten')
  })
  it('does not offer another food that shares only the cooking word', async () => {
    expect(await match({ name: 'cooked beetroot', label: 'Betterave cuite', searchTerms: [] }, 'fr')).toEqual([])
  })
  it('leaves an app in English as it was', async () => {
    expect(await match(lentils, 'en')).toEqual([])
  })
})

describe('own foods that only share a word (#182)', () => {
  beforeEach(resetRateLimits)
  const mine = async (id: string, names: string[]) => {
    const u = await signUp(id)
    for (const name of names) await contributeFood(h.db, u as unknown as Parameters<typeof contributeFood>[1], { name, basisUnit: 'g', nutrients: { energy: 100 }, servings: [] } as unknown as Parameters<typeof contributeFood>[2])
    return async (name: string, label: string, searchTerms: string[] = [], locale = 'de') => (await matchCandidate(h.db, u.id, { name, label, searchTerms }, { locale })).map((f) => f.name)
  }
  beforeAll(async () => {
    await upsertFoods(h.db, [food('tuna-salad', 'Tuna salad', 187), food('mixed-salad', 'Salad, mixed greens, raw', 20), food('sauce-red', 'Sauce, red, chili', 90), food('nigiri', 'Sushi, nigiri, tuna', 140)])
  })
  it('are never first when the catalogue has the food', async () => {
    const m = await mine('kinds', ['Salat Granatapfel-Armband', 'Joghurtsauce'])
    expect((await m('tuna salad', 'Thonsalat', ['salad']))[0]).toBe('Tuna salad')
    expect((await m('mixed salad', 'Gemischter Salat', ['green salad', 'salad']))[0]).toBe('Salad, mixed greens, raw')
    expect((await m('red sauce', 'Rote Sauce', ['chili sauce']))[0]).toBe('Sauce, red, chili')
  })
  it('a tuna salad is one in either German, and by its English name', async () => {
    const m = await mine('tuna', ['Thunfischsalat', 'Salat Granatapfel-Armband'])
    expect((await m('tuna salad', 'Thonsalat'))[0]).toBe('Thunfischsalat')
    expect((await m('tuna salad', 'Hausgemachter Thunfischsalat'))[0]).toBe('Thunfischsalat')
    expect((await m('tuna nigiri', 'Thunfisch-Nigiri'))[0]).toBe('Sushi, nigiri, tuna')
  })
  it('one that really is the food stays first', async () => {
    const m = await mine('really', ['Quark Vanille', 'Vollkornbrot', 'Skyr', 'Omas Linsensuppe', 'Protein porridge'])
    expect((await m('bread', 'Brot'))[0]).toBe('Vollkornbrot')
    expect((await m('skyr with berries', 'Skyr mit Beeren'))[0]).toBe('Skyr')
    expect((await m('lentil soup', 'Linsensuppe'))[0]).toBe('Omas Linsensuppe')
    expect((await m('vanilla curd', 'Vanillequark'))[0]).toBe('Quark Vanille')
    expect((await m('porridge', 'porridge', ['oatmeal'], 'en'))[0]).toBe('Protein porridge')
  })
  it('goes by the head word: apples are not an apple tart, coffee not coffee with milk', async () => {
    const YES: [string, string, string][] = [
      ['Brot', 'Vollkornbrot', 'de'], ['Quark', 'Magerquark', 'de'], ['Smoothie', 'Beerensmoothie', 'de'], ['Vanilleeis', 'Rahmglace Vanille', 'de'], ['Schokoladeneis', 'Glace Schokolade', 'de'], ['Kaffeeeis', 'Kaffeeglace', 'de'],
      ['Schlagsahne', 'Schlagrahm', 'de'], ['Haferdrink', 'Hafermilch', 'de'], ['Birchermüsli', 'Birchermüesli', 'de'], ['Hühnersuppe', 'Pouletsuppe', 'de'], ['Nudelsalat', 'Teigwarensalat', 'de'], ['Thonsalat', 'Thunfischsalat', 'de'], ['Rote-Bete-Salat', 'Randensalat', 'de'],
      ['Petto di pollo alla griglia', 'Petto di pollo', 'it'], ['Pechuga de pollo a la plancha', 'Pechuga de pollo', 'es'], ['Pommes de terre à la vapeur', 'Pommes de terre', 'fr'], ['Cabillaud au four', 'Filet de cabillaud', 'fr'], ['Patatas al horno', 'Patatas', 'es'], ['Légumes au four', 'Légumes rôtis', 'fr'],
      ['beef lasagna', "Mom's lasagna", 'en'], ['bread', 'Bread, whole wheat', 'en'], ['grilled chicken breast', 'Chicken breast', 'en'], ['naan', 'Garlic naan', 'en'], ['Confiture de fraises', 'Bonne Maman Confiture de fraises', 'fr'], ['Pain de mie', 'Harrys Pain de mie', 'fr'], ['Yogurt greco', 'Fage Yogurt greco 0%', 'it'], ['Biscotti', 'Mulino Bianco Biscotti', 'it'], ['Yogur griego', 'Hacendado Yogur griego', 'es'], ['Pan integral', 'Bimbo Pan de molde integral', 'es'], ['Sữa chua', 'Vinamilk Sữa chua', 'vi'],
      ['protein shake', 'Protein Shake 500ml', 'en'], ['milk', 'Milk 1.5% fat', 'en'], ['banana', 'Banana (medium)', 'en'], ['oat milk', 'Oatly Oat Milk Barista', 'en'], ['peanut butter', 'Skippy Peanut Butter Creamy', 'en'], ['vanilla yogurt', 'Chobani Greek Yogurt Vanilla', 'en'], ['cheddar cheese', 'Cheddar Tillamook', 'en'], ['spaghetti', 'Barilla Spaghetti No. 5', 'en'],
      ['Skyr', 'Emmi Skyr Nature', 'de'], ['Haferflocken', 'Migros Bio Haferflocken', 'de'], ['Quark', 'Quark 20%', 'de'], ['Vollmilch', 'M-Budget Vollmilch 3.5%', 'de'], ['Naturjoghurt', 'Emmi Joghurt Nature', 'de'], ['Kartoffelsalat', 'Omas Kartoffelsalat', 'de'], ['Zucchettikuchen', 'Lindas Zucchettikuchen', 'de'],
      ['牛奶', '伊利纯牛奶', 'zh-Hans'], ['红烧肉', '妈妈的红烧肉', 'zh-Hans'], ['鸡胸肉', '鸡胸肉(熟)', 'zh-Hans'], ['面包', '全麦面包', 'zh-Hans'], ['水煮鸡蛋', '鸡蛋', 'zh-Hans'],
    ]
    const NO: [string, string, string][] = [
      ['Milch', 'Kaffee mit Milch', 'de'], ['Milch', 'Milchreis', 'de'], ['Milch', 'Hafermilch', 'de'], ['Paprika', 'Zweifel Chips Paprika', 'de'], ['Erdbeere', 'Danone Activia Erdbeere', 'de'], ['milk', 'Coconut milk', 'en'], ['peanut butter', 'Peanut butter cookies', 'en'], ['tuna salad', 'Tuna salad sandwich', 'en'], ['rice', 'Fried rice', 'en'], ['Pomme', 'Compote pomme', 'fr'], ['牛奶', '香蕉牛奶', 'zh-Hans'], ['Kaffee', 'Kaffee mit Milch', 'de'], ['Apfel', 'Apfelwähe', 'de'], ['Käse', 'Käsekuchen', 'de'], ['Tomate', 'Tomatensauce', 'de'], ['Reis', 'Reiswaffeln', 'de'], ['Eier', 'Eiersalat', 'de'], ['Apfelkuchen', 'Apfel', 'de'],
      ['Thonsalat', 'Salat Granatapfel-Armband', 'de'], ['Gemischter Salat', 'Salat Granatapfel-Armband', 'de'], ['Rote Sauce', 'Joghurtsauce', 'de'], ['Thunfisch-Nigiri', 'Thunfischsalat', 'de'],
      ['banana', 'Banana bread', 'en'], ['potato', 'Potato soup', 'en'], ['orange', 'Orange chicken', 'en'], ['steamed white rice', 'Fried rice', 'en'], ['roasted chicken', 'Fried chicken', 'en'], ['green beans', 'Baked beans', 'en'], ['boiled egg', 'Fried egg sandwich', 'en'],
      ['Pomme', 'Tarte aux pommes', 'fr'], ['Pomme', 'Pommes de terre', 'fr'], ['Lait', "Lait d'amande", 'fr'], ['Latte', 'Latte di avena', 'it'], ['Pan', 'Pan con tomate', 'es'], ['Manzana', 'Tarta de manzana', 'es'], ['鸡蛋', '番茄炒鸡蛋', 'zh-Hans'], ['牛肉', '牛肉面', 'zh-Hans'], ['苹果', '苹果派', 'zh-Hans'],
    ]
    const is = ([l, n, loc]: [string, string, string]) => sameInGerman(l, loc).some((x) => sameFood(x, n, loc))
    expect(YES.filter((x) => !is(x)).map((x) => x.join(' | '))).toEqual([])
    expect(NO.filter(is).map((x) => x.join(' | '))).toEqual([])
  })
  it('a plain ingredient does not take the products made of it', () => {
    const NO: [string, string, string, string][] = [
      ['chicken', 'chicken', 'Chicken nuggets Tyson', 'en'], ['apple', 'apple', 'Apple turnover', 'en'], ['mushrooms', 'mushrooms', 'Mushroom risotto', 'en'], ['cheese', 'cheese', 'Cheese crackers Goldfish', 'en'], ['fish', 'fish', 'Fish tacos', 'en'], ['pear', 'pear', "Bird's Eye Garden Peas 800g", 'en'], ['potatoes', 'potatoes', 'Potato gnocchi', 'en'],
      ['apricot', 'Abricot', 'Nectar abricot', 'fr'], ['salmon', 'Saumon', 'Blinis saumon', 'fr'], ['ham', 'Jambon', 'Crêpe jambon fromage', 'fr'], ['spinach', 'Spinaci', 'Ravioli ricotta spinaci', 'it'], ['tuna', 'Tonno', 'Tramezzino tonno', 'it'], ['peach', 'Melocotón', 'Néctar melocotón', 'es'], ['shrimp', 'Camarão', 'Rissol camarão', 'pt'],
      ['hazelnuts', 'Haselnuss', 'Ragusa Haselnuss', 'de'], ['mixed vegetables', 'Gemüse', 'Knorr Bouillon Gemüse', 'de'], ['spinach', 'Spinat', 'Ravioli Spinat', 'de'], ['pumpkin', 'Kürbis', 'Gnocchi Kürbis', 'de'], ['plain yogurt', 'Naturjoghurt', 'Joghurt Erdbeer', 'de'], ['chickpea stew', 'Cocido', 'ElPozo Jamón cocido', 'es'],
    ]
    const YES: [string, string, string, string][] = [
      ['apple', 'apple', 'Organic apple', 'en'], ['chicken', 'chicken', 'Roasted chicken', 'en'], ['eggs', 'eggs', "Eggland's Best Large Eggs 12 ct", 'en'], ['strawberries', 'strawberries', 'Strawberry', 'en'], ['eggs', 'Eier', 'Bio Eier 6 x 53 g', 'de'], ['tomatoes', 'Tomaten', 'Cherrytomaten', 'de'], ['carrots', 'Rüebli', 'Rüebli', 'de'], ['banana', 'Banane', 'Banane (mittel)', 'de'], ['potatoes', 'Pommes de terre', 'Pommes de terre', 'fr'],
      ['fusilli', 'Fusilli', 'De Cecco Fusilli n. 34', 'it'], ['butter', 'Manteiga', 'Mimosa Manteiga com sal 250 gr', 'pt'], ['chickpea stew', 'Cocido', 'Cocido de mi madre', 'es'], ['ragu', 'Ragù', 'Ragù della zia', 'it'], ['plain yogurt', 'Naturjoghurt', 'Emmi Joghurt Nature', 'de'], ['spaghetti', 'Spaghetti', 'Barilla Spaghetti No. 5', 'de'],
    ]
    const is = ([en, l, n, loc]: [string, string, string, string]) => sameInGerman(l, loc).some((x) => sameFood(x, n, loc, en))
    expect(NO.filter(is).map((x) => x.join(' | '))).toEqual([])
    expect(YES.filter((x) => !is(x)).map((x) => x.join(' | '))).toEqual([])
  })
  it('a grilled vegetable is found as itself, and orange juice is no orange', async () => {
    const it_ = await mine('grill', ['Zucchine', "Jus d'orange"])
    expect((await it_('grilled zucchini', 'Zucchine alla griglia', [], 'it'))[0]).toBe('Zucchine')
    expect((await it_('orange', 'Orange', [], 'fr'))[0]).not.toBe("Jus d'orange")
  })
  it('a wide search term does not make it the food, and with only own foods the estimate stands in', async () => {
    const m = await mine('wide', ['Egg salad', 'Banana bread', 'Overnight oats'])
    expect((await m('coleslaw', 'coleslaw', ['cabbage salad', 'salad'], 'en'))[0]).not.toBe('Egg salad')
    expect((await m('ciabatta', 'ciabatta', ['bread'], 'en'))[0]).not.toBe('Banana bread')
    const u = await signUp('only')
    await contributeFood(h.db, u as unknown as Parameters<typeof contributeFood>[1], { name: 'Salat mit Granatapfel', basisUnit: 'g', nutrients: { energy: 100 }, servings: [] } as unknown as Parameters<typeof contributeFood>[2])
    expect(await matchCandidate(h.db, u.id, { name: 'mixed salad', label: 'Gemischter Salat', searchTerms: ['salad'] }, { locale: 'de', ownOnly: true })).toEqual([])
  })
  it('the same in an app in English', async () => {
    const m = await mine('english', ['Pomegranate salad', 'Tuna salad with corn'])
    expect((await m('tuna salad', 'tuna salad', ['salad'], 'en'))[0]).toBe('Tuna salad with corn')
    expect((await m('mixed salad', 'mixed salad', ['salad'], 'en'))[0]).toBe('Salad, mixed greens, raw')
  })
})
