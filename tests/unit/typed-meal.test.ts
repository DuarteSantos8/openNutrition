import { describe, expect, it } from 'vitest'
import { typedMeal } from '@/lib/describe'
import { parseIngredientLine, slicesIn } from '@/lib/import/recipe'

describe('a search with an amount in it', () => {
  it('sees one food with its amount, and searches for the food', () => {
    expect(typedMeal('200 g rice', 'en')).toEqual({ parts: ['200 g rice'], search: 'rice' })
    expect(typedMeal('200g chicken breast', 'en')?.search).toBe('chicken breast')
    expect(typedMeal('2 dl Milch', 'de')?.search).toBe('Milch')
    expect(typedMeal('3 Scheiben Brot', 'de')?.search).toBe('Brot')
    expect(typedMeal('200克鸡胸肉', 'zh-Hans')?.search).toBe('鸡胸肉')
  })
  it('sees several foods in one sentence', () => {
    expect(typedMeal('2 Eier und ein Toast', 'de')?.parts).toEqual(['2 Eier', 'ein Toast'])
    expect(typedMeal('2 eggs, toast', 'en')?.parts).toEqual(['2 eggs', 'toast'])
  })
  it('a bare number stays in the search: it can be part of a name', () => {
    expect(typedMeal('2 eggs', 'en')?.search).toBe('2 eggs')
    expect(typedMeal('2 pretzels', 'en')).toEqual({ parts: ['2 pretzels'], search: '2 pretzels' })
  })
  it('leaves ordinary searches alone', () => {
    for (const q of ['rice', 'mac and cheese', 'bread, white', 'fish & chips', '2% milk', '3,5 % Milch', '7 up', '7up zero', '7 up free', '200 g', '2', '2 cups', '3 slices', '200 grams', '2 Scheiben', '200 Gramm', '2 Tassen', 'half fat milk', '7 grain bread', '3 in 1 coffee', 'one pot pasta', '1 cup noodles', 'Vier Jahreszeiten Pizza', 'media luna', 'tres leches', 'un café con leche', 'hai san', 'avocado', 'anchovies']) expect(typedMeal(q, 'en'), q).toBeNull()
    expect(typedMeal('三杯茄子', 'zh-Hant')).toBeNull()
  })
  it('knows short names', () => {
    for (const [q, l] of [['200 g gà', 'vi'], ['2 quả ổi', 'vi'], ['100 g Ei', 'de'], ['200 ml tè', 'it']]) expect(typedMeal(q, l)?.parts, q).toEqual([q])
  })
  it('an amount after the comma belongs to the food before it', () => {
    expect(typedMeal('milk, 1 cup', 'en')?.parts).toEqual(['1 cup milk'])
    expect(typedMeal('rice, 200 g, 2 eggs', 'en')?.parts).toEqual(['200 g rice', '2 eggs'])
  })
  it('one amount before a dish with "and" in it offers nothing, and searches for the dish', () => {
    expect(typedMeal('200 g mac and cheese', 'en')).toEqual({ parts: null, search: 'mac and cheese' })
    expect(typedMeal('fish and chips 300 g', 'en')).toEqual({ parts: null, search: 'fish and chips' })
    expect(typedMeal('200 g skyr and a banana', 'en')?.parts).toHaveLength(2)
    expect(typedMeal('1 cup soup', 'en')?.parts).toEqual(['1 cup soup'])
  })
  it('reads numbers the way they are meant', () => {
    expect(parseIngredientLine('1,000 g rice')).toMatchObject({ amount: 1000, unit: 'g' })
    expect(parseIngredientLine('1,500 kg Kartoffeln')).toMatchObject({ amount: 1500, unit: 'g' })
    expect(parseIngredientLine('2 x 200 g rice')).toMatchObject({ amount: 400, unit: 'g', food: 'rice' })
    expect(parseIngredientLine('200 ml ca cao').food).toBe('ca cao')
    expect(parseIngredientLine('0,500 g Hefe')).toMatchObject({ amount: 0.5, unit: 'g' })
    expect(parseIngredientLine('2x eggs')).toMatchObject({ amount: 2, food: 'eggs' })
    expect(parseIngredientLine('ba quả trứng')).toMatchObject({ amount: 3, food: 'trứng' })
  })
})

describe('slices and pieces', () => {
  it('are counted, not searched for', () => {
    for (const [line, food] of [['3 slices bread', 'bread'], ['3 slices of bread', 'bread'], ['2 Scheiben Brot', 'Brot'], ['deux tranches de pain', 'pain'], ['2 fette di pane', 'pane'], ['2 rebanadas de pan', 'pan'], ['2 fatias de pão', 'pão']])
      expect(parseIngredientLine(line), line).toMatchObject({ unit: null, food, slices: true })
    expect(parseIngredientLine('2 Stück Kuchen')).toMatchObject({ amount: 2, food: 'Kuchen' })
    expect(parseIngredientLine('2 Stück Kuchen').slices).toBeUndefined()
    expect(parseIngredientLine("3 tranches d'ananas")).toMatchObject({ food: 'ananas' })
  })
  it('a name that only starts alike stays whole', () => {
    expect(parseIngredientLine('sliced bread').food).toBe('bread')
    expect(parseIngredientLine('200 g fettuccine')).toMatchObject({ unit: 'g', food: 'fettuccine' })
    expect(parseIngredientLine('2 pieces')).toMatchObject({ food: 'pieces' })
  })
  it('are recognised in Vietnamese and Chinese', () => {
    for (const [line, food] of [['3 lát bánh mì', 'bánh mì'], ['3片面包', '面包'], ['兩片吐司', '吐司'], ['面包 2片', '面包']]) expect(parseIngredientLine(line), line).toMatchObject({ unit: null, food, slices: true })
  })
  it('keep names that begin with a number word', () => {
    for (const [line, amount, food] of [['ba chỉ heo 200g', 200, 'ba chỉ heo'], ['quatre épices 5 g', 5, 'quatre épices'], ['Quattro formaggi 200 g', 200, 'Quattro formaggi'], ['cinco especias', null, 'cinco especias']] as const) expect(parseIngredientLine(line), line).toMatchObject({ amount, food })
  })
  it('are thick or thin, which is not the food', () => {
    for (const [line, food] of [['2 large slices of bread', 'bread'], ['2 dicke Scheiben Brot', 'Brot'], ['3 fette prosciutto', 'prosciutto'], ['2 slices thin crust pizza', 'thin crust pizza'], ['2 slices thick cut bacon', 'thick cut bacon']]) expect(parseIngredientLine(line), line).toMatchObject({ food, slices: true })
    expect(slicesIn('1 large or thick slice')).toBe(1)
  })
  it('do not take away half a name', () => {
    expect(parseIngredientLine('8 fette biscottate')).toMatchObject({ food: 'fette biscottate' })
    expect(parseIngredientLine('2 fette spesse di pane')).toMatchObject({ food: 'pane', slices: true })
    expect(parseIngredientLine('3 tranches fines de jambon')).toMatchObject({ food: 'jambon' })
    expect(parseIngredientLine('2 tranches pain de mie')).toMatchObject({ food: 'pain de mie' })
  })
  it('know how many of them a portion is', () => {
    expect(['1 slice', '1 Scheibe (40 g)', 'tranche', '1 large slice', '2 slices', '1 lát', '2片'].map(slicesIn)).toEqual([1, 1, 1, 1, 2, 1, 2])
    expect(['1 loaf', '1 egg', 'fettuccine', '1 cup slices with skin', '薯片', '1/2 slice'].map(slicesIn)).toEqual([null, null, null, null, null, null])
  })
})
