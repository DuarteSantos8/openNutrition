import { describe, expect, it } from 'vitest'
import { libraryTemplate, mergeLibraries, nameKey, readLibrary } from '@/lib/import/library'
import { fitAmount, noChoices, recipeState, suggestion, type LibraryPlan } from '@/lib/import/library-plan'
import { readExport, TooManyRows } from '@/lib/import/parse'
import { decode } from '@/modules/imports/service'

const read = (csv: string) => readLibrary(csv)!
const HEAD = 'recipe,portions,cooked_weight_g,name,brand,amount,unit,grams,energy_kcal,protein_g,carbs_g,fat_g\n'

describe('the library file (#163)', () => {
  it('reads recipes row by row and foods of their own', () => {
    const l = read(`${HEAD}Moon soup,4,1450,Lentils,,300,g,,,,,\nmoon SOUP,,,Carrot,,3,piece,210,,,,\nMoon soup,,,,,,,,1400,80,190,32\n,,,Star biscuit,Example,2,piece,50,220,4,30,9\n`)
    expect(l.unread).toEqual([])
    expect(l.recipes).toHaveLength(1)
    expect(l.recipes[0]).toMatchObject({ name: 'Moon soup', portions: 4, cookedWeightG: 1450 })
    expect(l.recipes[0].lines.map((x) => [x.row, x.name, x.amount, x.unit, x.word, x.grams])).toEqual([[2, 'Lentils', 300, 'g', '', null], [3, 'Carrot', 3, null, 'piece', 210]])
    // the totals are for the whole recipe: one portion weighs 362.5 g and has a quarter of them
    expect(l.recipes[0].whole).toMatchObject({ basisUnit: 'g', servings: [{ quantity: 362.5, unit: 'g' }] })
    expect((l.recipes[0].whole!.nutrients.energy! * 362.5) / 100).toBeCloseTo(350, 0)
    expect(l.foods[0]).toMatchObject({ name: 'Star biscuit', brand: 'Example', basis: { basisUnit: 'g', nutrients: { energy: 440, protein: 8 }, servings: [{ label: 'piece', quantity: 25, unit: 'g' }] } })
  })

  it('takes headers in any case, with spaces and units, semicolons and a decimal comma', () => {
    const l = read('Recipe;Portions;Name;Amount;Unit;Energy (kcal);Protein (g);Salt [g];Sodium (g)\n;;Quark cloud;100;g;66,5;12,125;;0,04\n;;Big batch;1.250,5;g;1.250;10;1,5;\n')
    expect(l.foods[0].basis.nutrients).toEqual({ energy: 66.5, protein: 12.125, sodium: 40 })
    expect(l.foods[1].basis.nutrients.energy).toBeCloseTo(99.96, 1)
    expect(l.foods[1].basis.nutrients.sodium).toBeCloseTo(47.98, 1)
  })

  it('never reads 0,125 as 125, nor 1,234 in a file with decimal points as 1.234', () => {
    expect(read('name;amount;unit;kcal\nA;0,125;kg;100\n').foods[0].basis.nutrients.energy).toBe(80)
    expect(read('name,amount,unit,kcal\nA,"1,234",g,1234.5\n').foods[0].basis.nutrients.energy).toBeCloseTo(100.04, 1)
  })

  it('reads amounts with the unit in the same cell, fractions, kJ and volumes', () => {
    const l = read(`recipe,name,amount,unit,grams,energy_kj\nR,Milk,2 dl,,,\nR,Onion,1/2,,40 g,\nR,Oil,2,EL,,\n,Tea,250,ml,,418.4\n`)
    expect(l.recipes[0].lines.map((x) => [x.amount, x.unit, x.grams])).toEqual([[200, 'ml', null], [0.5, null, 40], [2, 'tbsp', null]])
    expect(l.foods[0].basis).toMatchObject({ basisUnit: 'ml', nutrients: { energy: 40 }, servings: [{ quantity: 250, unit: 'ml' }] })
  })

  it('a food without a weight is per portion, and grams next to 100 g are its portion', () => {
    const l = read(`${HEAD},,,Canteen plate,,1,portion,,640,30,70,22\n,,,Loose oats,,100,g,45,370,13,59,7\n`)
    expect(l.foods[0].basis).toMatchObject({ basisUnit: 'serving', nutrients: { energy: 640 } })
    expect(l.foods[1].basis).toMatchObject({ basisUnit: 'g', nutrients: { energy: 370 }, servings: [{ quantity: 45, unit: 'g' }] })
  })

  it('lists what it cannot read, with the row of the spreadsheet and the reason', () => {
    const l = read(`${HEAD},,,Only a name,,,,,,,,\n\n,,,No calories,,100,g,,,5,,\n,,,Too much,,1,piece,10,500,,,\n,,,,,100,g,,50,,,\n,,,Twin,,100,g,,50,,,\n,,,twin,,100,g,,60,,,\nBad,500,,Rice,,100,g,,,,,\nEmpty,2,,,,,,,,,,\n`)
    expect(l.unread.map((u) => [u.row, u.name, u.reason])).toEqual([
      [2, 'Only a name', 'numbers'], [4, 'No calories', 'energy'], [5, 'Too much', 'tooHigh'], [6, '', 'name'], [8, 'twin', 'twice'], [9, 'Bad', 'portions'], [10, 'Empty', 'empty'],
    ])
    expect(l.foods.map((f) => f.name)).toEqual(['Twin'])
  })

  it('keeps names in other scripts apart', () => {
    expect(nameKey('Борщ')).not.toBe(nameKey('Плов'))
    expect(read('name,amount,unit,kcal\nБорщ,100,g,50\nПлов,100,g,150\n').foods).toHaveLength(2)
  })

  it('leaves diaries and foreign files alone', () => {
    expect(readLibrary('a,b\n1,2\n')).toBeNull()
    expect(readLibrary('Date,Note\n2026-09-03,hi\n')).toBeNull()
    expect(readExport(libraryTemplate('en'))).toBeNull()
  })

  it('the same file picked twice is one library', () => {
    const csv = `${HEAD}Moon soup,2,,Lentils,,300,g,,,,,\n,,,Star biscuit,,100,g,,440,,,\n`
    const m = mergeLibraries([readLibrary(csv, 0)!, readLibrary(csv, 1)!])
    expect([m.recipes.length, m.recipes[0].lines.length, m.foods.length]).toEqual([1, 1, 1])
  })

  it.each(['en', 'de', 'zh-Hans'])('the template reads back without a word of complaint (%s)', (locale) => {
    const l = read('\uFEFF' + libraryTemplate(locale))
    expect(l.unread).toEqual([])
    expect(l.recipes[0]).toMatchObject({ name: 'Lentil stew', portions: 4, cookedWeightG: 1450 })
    expect(l.recipes[0].lines).toHaveLength(4)
    expect(l.foods).toHaveLength(4)
    expect(l.foods.find((f) => f.name === 'Seed crackers')!.basis.nutrients.protein).toBe(17.5)
    expect(l.foods[0].basis.nutrients).toMatchObject({ energy: 290, sodium: 5600 })
  })

  it('reads a file saved by Excel on Windows', () => {
    expect(decode(new Uint8Array([0x4d, 0xfc, 0x65, 0x73, 0x6c, 0x69]))).toBe('Müesli')
    expect(decode(new TextEncoder().encode('Müesli'))).toBe('Müesli')
  })
})

describe('amounts a food understands', () => {
  const egg = { basisUnit: 'g' as const, nutrients: { energy: 143 }, servings: [{ id: 'p1', label: '1 cup', quantity: 243, unit: 'g' as const }, { id: 'p2', label: '1 large', quantity: 50, unit: 'g' as const }] }
  const q = (amount: number | null, unit: string | null, word = '', grams: number | null = null) => ({ amount, unit, word, grams })
  it('takes the weight before a count, and one piece only where the food has one', () => {
    expect(fitAmount(egg, q(3, null, '', 180))).toEqual({ amount: 180, unit: 'g' })
    expect(fitAmount(egg, q(3, null, 'Stück'))).toEqual({ amount: 3, unit: 'serving:p2' })
    expect(fitAmount({ ...egg, servings: egg.servings.slice(0, 1) }, q(3, null, 'piece'))).toBeNull()
  })
  it('asks instead of guessing', () => {
    expect(fitAmount(egg, q(200, 'ml'))).toBeNull()
    expect(fitAmount(egg, q(1, null, 'can'))).toBeNull()
    expect(fitAmount(egg, q(1, null, 'portion'))).toBeNull()
    expect(fitAmount(egg, q(null, null))).toBeNull()
  })
})

describe('when a recipe is complete', () => {
  const food = { id: 'x', name: 'Lentils', brand: null, basis: { basisUnit: 'g' as const, nutrients: { energy: 350 } } }
  const line = (id: string, amount: number | null) => ({ id, row: 2, item: 'lentils', name: 'Lentils', brand: null, amount, unit: amount ? 'g' : null, word: '', grams: null })
  const plan = (sure: boolean, lines = [line('0:2', 100)]): LibraryPlan => ({
    recipes: [{ key: 'r', name: 'R', portions: 1, cookedWeightG: null, lines, whole: food.basis }],
    items: { lentils: { key: 'lentils', name: 'Lentils', brand: null, sure, food, row: null } },
    foods: [], lookalikes: [], have: [], unread: [], ignored: [],
  })
  const state = (p: LibraryPlan, c = noChoices()) => recipeState(p, p.recipes[0], c, {}).state
  it('an uncertain match waits for the person', () => {
    expect(state(plan(true))).toBe('recipe')
    expect(state(plan(false))).toBe('open')
    expect(state(plan(false), { ...noChoices(), items: { lentils: { use: 'food', id: 'x' } } })).toBe('recipe')
    expect(state(plan(false), { ...noChoices(), recipes: { r: 'food' } })).toBe('food')
  })
  it('a missing amount is asked for, and leaving every line out leaves no recipe', () => {
    const p = plan(true, [line('0:2', null)])
    expect(state(p)).toBe('open')
    expect(state(p, { ...noChoices(), lines: { '0:2': { amount: 80, unit: 'g' } } })).toBe('recipe')
    // nothing left of it: it stays out, there is no question to answer
    expect(state(p, { ...noChoices(), lines: { '0:2': 'out' } })).toBe('out')
  })
})

describe('files that try it', () => {
  it('millions of empty lines cost nothing and do not shift the row numbers', () => {
    const t0 = Date.now()
    const l = read(`name,amount,unit,kcal\n${'\n'.repeat(4_000_000)}Moon bar,100,g,50\n`)
    expect(l.foods.map((f) => [f.name, f.row])).toEqual([['Moon bar', 4_000_002]])
    expect(Date.now() - t0).toBeLessThan(4000)
  }, 60_000)
  it('stops reading at the row limit', () => {
    expect(() => readLibrary(`name,amount,unit,kcal\n${'A,100,g,50\n'.repeat(50_001)}`)).toThrow(TooManyRows)
    expect(() => readExport(`date,name,kcal\n${'x,y,1\n'.repeat(200_001)}`)).toThrow(TooManyRows)
  })
  it('merges a big file quickly', () => {
    const l = read(`name,amount,unit,kcal\n${Array.from({ length: 49_000 }, (_, i) => `Star ${i},100,g,50`).join('\n')}`)
    const t0 = Date.now()
    expect(mergeLibraries([l, l]).foods).toHaveLength(49_000)
    expect(Date.now() - t0).toBeLessThan(2000)
  }, 60_000)
  it('one bad byte does not turn a UTF-8 file into another encoding', () => {
    const bytes = [...new TextEncoder().encode('Müesli, Crème ')]
    expect(decode(new Uint8Array([...bytes, 0xfc]))).toBe('Müesli, Crème \uFFFD')
  })
  it('finds the header under empty lines and rows of separators', () => {
    const l = read('\n;;;\nname;amount;unit;kcal\nMoon bar;100;g;50,5\n')
    expect(l.foods.map((f) => [f.name, f.row, f.basis.nutrients.energy])).toEqual([['Moon bar', 4, 50.5]])
  })
  it('says that a file with only a header has no rows', () => {
    expect(read(HEAD).unread).toEqual([{ row: 1, name: '', reason: 'noRows' }])
  })
  it('a diary with a date header nobody knows is not a list of own foods', () => {
    const diary = { foods: [], unread: [{ row: 1, reason: 'diary' }] }
    expect(readLibrary('Tag der Mahlzeit,Name,Calories\n2026-09-03,Toast,200\n2026-09-04,Soup,300\n')).toMatchObject({ ...diary, unread: [{ name: 'Tag der Mahlzeit', reason: 'diaryDate' }] })
    expect(readLibrary('fecha,nombre,calorias\n2026-09-03,Toast,200\n')).toMatchObject(diary)
    // the hint names the one column that needs another name
    const why = (head: string) => readLibrary(`${head}\n2026-09-03,Toast,200\n2026-09-04,Toast,200\n`)?.unread.map((u) => [u.name, u.reason])
    expect(why('Wann,Name,Calories')).toEqual([['Wann', 'diaryDate']])
    expect(why('Date,Name,Brennwert')).toEqual([['Brennwert', 'diaryEnergy']])
    expect(why('Wann,Name,Brennwert')).toEqual([['Wann', 'diary']])
    // per 100 g is not what was eaten: never "rename it to Calories"
    expect(why('Date,Name,Kcal per 100g')).toEqual([['Date', 'diary']])
    // a list of foods that also says since when
    for (const h of ['created_at', 'Date added', 'Purchased']) expect(readLibrary(`${h},name,calories\n2026-09-03,Toast,200\n2026-09-04,Soup,300\n`)).toMatchObject({ foods: [{ name: 'Toast' }, { name: 'Soup' }], ignored: [h], unread: [] })
  })
  it('names that are words of the language itself', () => {
    const l = mergeLibraries([read(`${HEAD}constructor,1,,constructor,,100,g,,350,,,\nconstructor,,,__proto__,,100,g,,50,,,\n`)])
    expect(l.recipes[0].lines).toHaveLength(2)
    for (const x of l.recipes[0].lines) {
      expect(Object.keys(l.rows)).toContain(x.item)
      expect(x.item in {}).toBe(false)
    }
  })
})

describe('which rows are the same thing', () => {
  it('only capitals and spaces make no difference', () => {
    expect(nameKey('Moon  Soup ')).toBe(nameKey('moon soup'))
    for (const [a, b] of [['Pâté', 'Pate'], ['Chili (hot)', 'Chili hot'], ['🍕', '🍜'], [`${'x'.repeat(250)}a`, `${'x'.repeat(250)}b`]]) expect(nameKey(a)).not.toBe(nameKey(b))
    expect(nameKey('🍕')).not.toBe('')
    expect(nameKey('a', 'b')).not.toBe(nameKey('a|b'))
    expect(nameKey('x'.repeat(5000)).length).toBeLessThan(400)
    const l = read(`${HEAD}${['Pâté', 'Pate', '🍕', '🍜', `${'x'.repeat(130)}a`, `${'x'.repeat(130)}b`].map((n) => `${n},1,,Rice,,100,g,,,,,`).join('\n')}\n`)
    expect(l.recipes).toHaveLength(6)
    expect(l.recipes.every((r) => r.name.length <= 120 && r.lines.length === 1)).toBe(true)
  })
  it('rows of one name with clearly different numbers are two ingredients', () => {
    const l = mergeLibraries([read(`${HEAD}A,1,,Rice,,100,g,,350,7,77,1\nB,1,,Rice,,200,g,,260,5,56,1\nC,1,,Rice,,50,g,,176,3.5,39,0.5\nD,1,,Rice,,80,g,,,,,\n`)])
    const item = (i: number) => l.recipes[i].lines[0].item
    expect(l.rows[item(0)].nutrients.energy).toBe(350)
    expect(l.rows[item(1)].nutrients.energy).toBe(130)
    expect(item(2)).toBe(item(0))
    // without numbers of its own it cannot be told which of the two it is
    expect(l.rows[item(3)]).toBeUndefined()
    // and while they agree, one question is enough
    const same = mergeLibraries([read(`${HEAD}A,1,,Rice,,100,g,,350,,,\nB,1,,rice,,200,g,,,,,\n`)])
    expect(same.recipes[0].lines[0].item).toBe(same.recipes[1].lines[0].item)
  })
  it('lists the copy of a recipe or food from a second file', () => {
    const m = mergeLibraries([0, 1].map((i) => readLibrary(`${HEAD}Moon soup,2,,Lentils,,${300 + i},g,,,,,\n,,,Star biscuit,,100,g,,440,,,\n`, i)!))
    expect(m.recipes[0].lines[0].amount).toBe(300)
    expect(m.unread).toEqual([{ row: 2, name: 'Moon soup', reason: 'twice' }, { row: 3, name: 'Star biscuit', reason: 'twice' }])
  })
})

describe('numbers and units', () => {
  const one = (head: string, row: string) => read(`${head}\n${row}\n`)
  const nutrients = (head: string, row: string) => one(head, row).foods[0]?.basis.nutrients
  it('reads columns per 100 g as what they are', () => {
    expect(nutrients('name,amount,unit,Energy per 100 g (kcal),iron_mg per 100 g', 'A,50,g,400,2')).toEqual({ energy: 400, iron: 2 })
    expect(one('name,Energy per 100 g (kcal)', 'A,400').foods[0].basis).toMatchObject({ basisUnit: 'g', nutrients: { energy: 400 } })
    expect(one('name,amount,unit,kcal/100g', 'A,1,slice,250').foods[0].basis).toMatchObject({ basisUnit: 'g', nutrients: { energy: 250 } })
    const l = one('recipe,name,amount,unit,grams,kcal per 100 g', 'R,Bread,2,slices,60,250')
    expect(l.lineEnergy['0:2']).toBe(150)
  })
  it('converts the unit a column or a cell names, and leaves out what cannot be converted', () => {
    expect(nutrients('name,amount,unit,kcal,Vitamin D (IU),salt_mg', 'A,100,g,50,400,500')).toEqual({ energy: 50, vitamin_d: 10, sodium: 200 })
    const l = one('name,amount,unit,kcal,Vitamin A (IU),Vitamin C (%),Protein (kcal)', 'A,100,g,50,400,5,20')
    expect(l.foods[0].basis.nutrients).toEqual({ energy: 50 })
    expect(l.ignored).toEqual(['Vitamin A (IU)', 'Vitamin C (%)', 'Protein (kcal)'])
    expect(nutrients('name,amount,unit,energy_kcal,salt_g', 'A,100,g,800 kJ / 190 kcal,500 mg')).toEqual({ energy: 190, sodium: 200 })
    expect(nutrients('name,amount,unit,Energy (kJ/kcal)', 'A,100,g,800 kJ / 190 kcal')).toEqual({ energy: 190 })
    expect(nutrients('name,amount,unit,kcal', 'A,100,g,418.4 kJ')).toEqual({ energy: 100 })
  })
  it('reads weights with their unit, fractions and what a spreadsheet makes of big numbers', () => {
    const l = one('recipe;portions;cooked_weight_g;name;amount;unit;grams', 'R;2;1,45 kg;Dough;1½;piece;1 kg')
    expect(l.recipes[0]).toMatchObject({ cookedWeightG: 1450, lines: [{ amount: 1.5, grams: 1000 }] })
    expect(one('name,amount,unit,kcal', 'A,1.2E+3,g,1200').foods[0].basis.nutrients.energy).toBe(100)
    expect(one('recipe,name,amount,unit', 'R,Onion,½,piece').recipes[0].lines[0].amount).toBe(0.5)
  })
  it('text behind a number makes it unreadable, and says so', () => {
    const l = one('name,amount,unit,kcal,protein_g', 'A,100,g,50,5 or 6')
    expect(l.foods[0].basis.nutrients).toEqual({ energy: 50 })
    expect(l.unread).toEqual([{ row: 2, name: 'A', reason: 'part', cell: '5 or 6' }])
    expect(one('name,amount,unit,kcal', 'A,100,g,50-60').unread).toEqual([{ row: 2, name: 'A', reason: 'cell', cell: '50-60' }])
    expect(one('name,amount,unit,kcal,protein_g', 'A,100,g,50,-').unread).toEqual([])
    expect(one('name,amount,unit,kcal', 'A,3-4,piece,50').unread).toEqual([{ row: 2, name: 'A', reason: 'cell', cell: '3-4' }])
    // an ingredient: the amount is asked for, with what the file says
    expect(one('recipe,name,amount,unit', 'R,Egg,3-4,piece').recipes[0].lines[0]).toMatchObject({ amount: null, unit: null, word: '3-4 piece' })
    expect(one('recipe,name,amount,unit', 'R,Egg,1 2,piece').recipes[0].lines[0].amount).toBeNull()
  })
  it('knows the usual columns in the languages of the app and names the ones it leaves out', () => {
    const l = one('Name;Menge;Einheit;Kalorien;Eiweiss;Kohlenhydrate;Fett;Ballaststoffe;Notiz', 'A;50;g;100;5;10;2,5;1;gut')
    expect(l.foods[0].basis.nutrients).toEqual({ energy: 200, protein: 10, carbohydrate: 20, fat: 5, fibre: 2 })
    expect(l.ignored).toEqual(['Notiz'])
    for (const [head, energy] of [['nom,quantité,unité,énergie (kcal),protéines,glucides,lipides', 200], ['nome,quantità,unità,calorie,proteine,carboidrati,grassi', 200], ['nombre,cantidad,unidad,calorías,proteínas,hidratos de carbono,grasas', 200], ['nome,quantidade,unidade,calorias,proteínas,carboidratos,gorduras', 200], ['tên,số lượng,đơn vị,calo,chất đạm,carb,chất béo', 200], ['名称,数量,单位,热量,蛋白质,碳水化合物,脂肪', 200], ['名稱,數量,單位,熱量,蛋白質,碳水化合物,脂肪', 200]] as const) {
      const f = one(head, 'A,50,g,100,5,10,2.5')
      expect(f.ignored).toEqual([])
      expect(f.foods[0].basis.nutrients).toEqual({ energy, protein: 10, carbohydrate: 20, fat: 5 })
    }
  })
  it('settles 1.125 by what a food can hold', () => {
    expect(nutrients('name;amount;unit;kcal;protein_g', 'A;100;g;50;1.125')).toEqual({ energy: 50, protein: 1.125 })
    expect(nutrients('name,amount,unit,kcal,protein_g', 'A,100,g,50,"1,125"')).toEqual({ energy: 50, protein: 1.125 })
    expect(one('name,amount,unit,kcal,protein_g', 'A,100,g,50,112').unread).toMatchObject([{ reason: 'tooMuch' }])
    // rounding of a small row is no mistake
    expect(one('name,amount,unit,kcal,carbs_g', 'Sugar cube,3.9,g,16,4').foods).toHaveLength(1)
  })
  it('100 without a unit is not 100 portions', () => {
    expect(one('name,amount,unit,kcal', 'A,100,,290').unread).toMatchObject([{ reason: 'unit' }])
    expect(one('name,amount,unit,kcal', 'A,2,,290').foods[0].basis.nutrients.energy).toBe(145)
    expect(fitAmount({ basisUnit: 'g', nutrients: {}, servings: [{ id: 's1', label: 'piece', quantity: 20, unit: 'g' }] }, { amount: 100, unit: null, word: '', grams: null })).toBeNull()
  })
  it('no liquid weighs two and a half times its volume', () => {
    const l = one('name,amount,unit,grams,kcal', 'Tea,100,ml,250,16')
    expect(l.foods[0].basis.density ?? null).toBeNull()
    expect(l.unread).toEqual([{ row: 2, name: 'Tea', reason: 'part', cell: '250' }])
    expect(one('name,amount,unit,grams,kcal', 'Syrup,100,ml,140,300').foods[0].basis.density).toBe(1.4)
  })
})

describe('counts and portion labels', () => {
  const food = (label: string, quantity: number, density?: number) => ({ basisUnit: 'g' as const, nutrients: { energy: 250 }, density, servings: [{ id: 's1', label, quantity, unit: 'g' as const }], defaultServingId: 's1' })
  const q = (amount: number | null, unit: string | null, word = '', grams: number | null = null) => ({ amount, unit, word, grams })
  it('a number in the label counts', () => {
    expect(fitAmount(food('2 slices (50 g)', 50), q(2, null, 'slices'))).toEqual({ amount: 1, unit: 'serving:s1' })
    expect(fitAmount(food('2 slices (50 g)', 50), q(3, null, 'slice'))).toEqual({ amount: 1.5, unit: 'serving:s1' })
    expect(fitAmount(food('Scheibe', 25), q(2, null, 'Scheiben'))).toEqual({ amount: 2, unit: 'serving:s1' })
  })
  it('a bare weight is not a piece, and a cup of slices is not a slice', () => {
    for (const label of ['30 g', '30g', '250 ml', 'portion', '1 serving (30 g)', 'box', '1 Packung']) for (const word of ['piece', '']) expect(fitAmount(food(label, 30), q(2, null, word))).toBeNull()
    expect(fitAmount(food('1 cup slices', 150), q(3, null, 'slices'))).toBeNull()
    expect(fitAmount(food('piece', 30), q(2, null, 'piece'))).toEqual({ amount: 2, unit: 'serving:s1' })
    expect(fitAmount(food('30 g', 30), q(2, null, 'portion'))).toEqual({ amount: 2, unit: 'serving:s1' })
  })
  it("the file's own weight wins", () => {
    expect(fitAmount(food('portion', 30, 0.9), q(2, 'tbsp', '', 24))).toEqual({ amount: 24, unit: 'g' })
    expect(fitAmount(food('piece', 30), q(2, null, 'piece', 80))).toEqual({ amount: 80, unit: 'g' })
    expect(fitAmount(food('piece', 30), q(100, 'g', '', 45))).toEqual({ amount: 100, unit: 'g' })
  })
})

describe('what the reviewer still found', () => {
  const one = (head: string, ...rows: string[]) => read(`${head}\n${rows.join('\n')}\n`)
  const energy = (head: string, row: string) => one(head, row).foods[0]?.basis.nutrients.energy

  it('whole numbers of small amounts are one spice, and the big row says what is in it', () => {
    const csv = (rows: string[]) => mergeLibraries([read(HEAD + rows.map((r, i) => `R${i},1,,Paprika,,${r}\n`).join(''))])
    const l = csv(['2,g,,6,0,1,0', '5,g,,14,1,3,1', '1,g,,3,0,1,0', '100,g,,282,14,54,13'])
    expect(new Set(l.recipes.map((r) => r.lines[0].item)).size).toBe(1)
    expect(l.rows.paprika.nutrients.energy).toBe(282)
    // a pinch fits both kinds of rice; it must not make them one
    const rice = csv(['1,g,,3,0,1,0', '100,g,,350,7,77,1', '100,g,,130,3,28,0'])
    expect(rice.recipes[1].lines[0].item).not.toBe(rice.recipes[2].lines[0].item)
  })
  it('offers a food of that name before the row, and the row before one that is only similar', () => {
    const basis = { basisUnit: 'g' as const, nutrients: { energy: 100 } }
    const item = { key: 'a', name: 'A', brand: null, sure: false, food: { id: 'x', name: 'A', brand: null, basis }, row: basis }
    expect(suggestion({ ...item, named: true })).toEqual({ use: 'food', id: 'x' })
    expect(suggestion(item)).toEqual({ use: 'row' })
  })
  it('is UTF-8 only when more letters say so than bytes are broken', () => {
    const w = (s: string) => decode(Uint8Array.from([...s].map((c) => c.charCodeAt(0))))
    expect(w('CAF\u00c9\u00ae, M\u00fcsli, Cr\u00e8me')).toBe('CAF\u00c9\u00ae, M\u00fcsli, Cr\u00e8me')
    expect(w('CAF\u00c9\u00ae, M\u00fcsli')).toBe('CAF\u00c9\u00ae, M\u00fcsli')
  })
  it('a price called Sale is not salt', () => {
    expect(one('name,amount,unit,kcal,Sale', 'A,100,g,50,2')).toMatchObject({ ignored: ['Sale'], foods: [{ basis: { nutrients: { energy: 50 } } }] })
    expect(one('name,amount,unit,kcal,Sale (g)', 'A,100,g,50,2').foods[0].basis.nutrients.sodium).toBe(800)
    expect(one('nome,quantità,unità,kcal,proteine,Sale', 'A,100,g,50,2,2').foods[0].basis.nutrients.sodium).toBe(800)
    expect(one('nom,quantité,unité,kcal,Sel', 'A,100,g,50,2').foods[0].basis.nutrients.sodium).toBe(800)
  })
  it('takes the unit of an amount or a weight from its header', () => {
    for (const h of ['Menge (g)', 'Amount (g)', 'amount_g', 'Gewicht (g)', 'Gewicht', 'poids (g)', 'peso', 'weight [g]']) expect([h, energy(`Name,${h},kcal`, 'A,50,100')]).toEqual([h, 200])
    expect(energy('Name,Amount (kg),kcal', 'A,2,1000')).toBe(50)
    expect(one('Name,Amount (ml),kcal', 'A,250,100').foods[0].basis).toMatchObject({ basisUnit: 'ml', nutrients: { energy: 40 } })
    // the header and the row say two different things
    expect(one('Name,Amount (g),unit,kcal', 'A,2,piece,100').unread).toMatchObject([{ reason: 'cell' }])
  })
  it('energy without a unit is checked against the macros, and the preview says how it was read', () => {
    const kj = one('Name,Menge,Einheit,Energie,Eiweiss,Kohlenhydrate,Fett', 'Karotte,100,g,170,0.9,9.6,0.2', 'Reis,100,g,1490,7,78,1')
    expect(kj.foods.map((f) => Math.round(f.basis.nutrients.energy!))).toEqual([41, 356])
    expect(kj.energyAs).toEqual({ name: 'Energie', unit: 'kJ' })
    const kcal = one('Name,Menge,Einheit,Energie,Eiweiss,Kohlenhydrate,Fett', 'Karotte,100,g,41,0.9,9.6,0.2')
    expect([kcal.foods[0].basis.nutrients.energy, kcal.energyAs?.unit]).toEqual([41, 'kcal'])
    expect(one('Name,Menge,Einheit,Energie', 'Karotte,100,g,170').energyAs?.unit).toBe('kcal')
    expect(one('Name,Menge,Einheit,Kalorien', 'Karotte,100,g,41').energyAs).toBeUndefined()
  })
  it('forgives the rounding of a spoon of oil, not a wrong weight', () => {
    expect(energy('name,amount,unit,kcal', 'Oil,4.5,g,45')).toBe(902)
    expect(energy('name,amount,unit,kcal', 'Oil,13,g,120')).toBe(902)
    expect(one('name,amount,unit,kcal', 'Oil,100,g,990').unread).toMatchObject([{ reason: 'tooHigh' }])
  })
  it('reads a weight in brackets, calories in words and about', () => {
    expect(one('name,amount,kcal', 'Milk,1 cup (240 ml),120').foods[0].basis).toMatchObject({ basisUnit: 'ml', nutrients: { energy: 50 } })
    expect(one('name,amount,kcal', 'Bread,2 slices (50 g),125').foods[0].basis).toMatchObject({ basisUnit: 'g', nutrients: { energy: 250 }, servings: [{ label: 'slices', quantity: 25 }] })
    for (const c of ['200 calories', '200 Kalorien', 'ca. 200', '~200']) expect([c, energy('name,amount,unit,kcal', `A,100,g,${c}`)]).toEqual([c, 200])
  })
  it('hundreds of energy columns are not all read', () => {
    const l = one(`name,${Array.from({ length: 900 }, () => 'kcal').join(',')}`, `A,${Array.from({ length: 900 }, () => 'x').join(',')}`)
    expect(l.unread.length).toBeLessThan(5)
    expect(l.ignored.length).toBeLessThanOrEqual(200)
  })
})
