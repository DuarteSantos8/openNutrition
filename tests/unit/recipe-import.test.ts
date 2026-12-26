import { describe, expect, it } from 'vitest'
import { parseIngredientLine, recipeFromHtml } from '@/lib/import/recipe'
import { isPrivateAddress } from '@/server/publicFetch'

const PAGE = `<html><head><script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},{"@type":["Recipe"],"name":"Chicken &amp; rice bowl","recipeYield":["4 servings"],"recipeIngredient":["500 g chicken breast, diced","2 cups rice","1 ½ tbsp olive oil","3 eggs","Salt and pepper to taste"]}]}</script></head><body></body></html>`

describe('recipe pages', () => {
  it('reads a schema.org Recipe out of the page, even inside @graph', () => {
    expect(recipeFromHtml(PAGE, 'https://x.example/r')).toEqual({ name: 'Chicken & rice bowl', servings: 4, url: 'https://x.example/r', ingredients: ['500 g chicken breast, diced', '2 cups rice', '1 ½ tbsp olive oil', '3 eggs', 'Salt and pepper to taste'] })
    expect(recipeFromHtml('<html>no recipe</html>')).toBeNull()
  })
  it('splits lines into amount, unit and food, in English and German', () => {
    expect(parseIngredientLine('500 g chicken breast, diced')).toMatchObject({ amount: 500, unit: 'g', food: 'chicken breast' })
    expect(parseIngredientLine('1 ½ tbsp olive oil')).toMatchObject({ amount: 1.5, unit: 'tbsp', food: 'olive oil' })
    expect(parseIngredientLine('1 1/2 cups rolled oats')).toMatchObject({ amount: 1.5, unit: 'cup', food: 'rolled oats' })
    expect(parseIngredientLine('3 eggs')).toMatchObject({ amount: 3, unit: null, food: 'eggs' })
    expect(parseIngredientLine('0,5 kg Kartoffeln')).toMatchObject({ amount: 500, unit: 'g', food: 'Kartoffeln' })
    expect(parseIngredientLine('2 EL Olivenöl')).toMatchObject({ amount: 2, unit: 'tbsp', food: 'Olivenöl' })
    expect(parseIngredientLine('200ml milk')).toMatchObject({ amount: 200, unit: 'ml', food: 'milk' })
    expect(parseIngredientLine('a banana')).toMatchObject({ amount: 1, unit: null, food: 'banana' })
    expect(parseIngredientLine('zwei Eier')).toMatchObject({ amount: 2, unit: null, food: 'Eier' })
    expect(parseIngredientLine('une banane')).toMatchObject({ amount: 1, food: 'banane' })
    expect(parseIngredientLine('dos huevos')).toMatchObject({ amount: 2, food: 'huevos' })
    expect(parseIngredientLine('200 g de arroz')).toMatchObject({ amount: 200, unit: 'g', food: 'de arroz' })
    expect(parseIngredientLine('Salt and pepper to taste')).toMatchObject({ amount: null, unit: null, food: 'Salt' })
  })
  it('knows the spoons, cups and pinches of six languages', () => {
    const LINES: [string, number, string, string][] = [
      ["2 cuillères à soupe d'huile d'olive", 2, 'tbsp', "huile d olive"], ['1 c. à café de sel', 1, 'tsp', 'sel'], ['1 c. à s. de farine', 1, 'tbsp', 'farine'], ['2 cucchiai di farina', 2, 'tbsp', 'farina'], ['1 cucchiaino di sale', 1, 'tsp', 'sale'],
      ['2 cucharadas de aceite', 2, 'tbsp', 'aceite'], ['1 cucharadita de canela', 1, 'tsp', 'canela'], ['1 taza de arroz', 1, 'cup', 'arroz'], ['2 colheres de sopa de azeite', 2, 'tbsp', 'azeite'],
      // a teaspoon: read as a tablespoon it is three times the salt
      ['1 colher (chá) de sal', 1, 'tsp', 'sal'], ['1 colher (sopa) de óleo', 1, 'tbsp', 'óleo'], ['2 xícaras (chá) de açúcar', 2, 'cup', 'açúcar'], ['1 Prise Salz', 0.0625, 'tsp', 'Salz'], ['un pizzico di sale', 0.0625, 'tsp', 'sale'],
      ['1 (14 oz) can chickpeas, drained', 14, 'oz', 'chickpeas'], ['1 Dose (400 g) Kichererbsen', 400, 'g', 'Kichererbsen'], ['2 cans (400 g) chopped tomatoes', 800, 'g', 'tomatoes'],
    ]
    for (const [line, amount, unit, food] of LINES) expect(parseIngredientLine(line), line).toMatchObject({ amount, unit, food })
  })
  it('an amount in brackets is what one can holds, or the same amount again', () => {
    const LINES: [string, number, string | null, string][] = [
      ['2 cups (250 g) all-purpose flour', 250, 'g', 'all-purpose flour'], ['200 g (7 oz) dark chocolate', 200, 'g', 'dark chocolate'], ['8 oz (225 g) cream cheese', 8, 'oz', 'cream cheese'], ['2 tbsp (30 ml) olive oil', 30, 'ml', 'olive oil'],
      ['2 EL (30 g) Butter', 30, 'g', 'Butter'], ['1 1/2 cups (190 g) flour', 190, 'g', 'flour'], ['2 (15 oz) cans black beans', 30, 'oz', 'black beans'], ['2 Dosen (à 400 g) Tomaten', 800, 'g', 'Tomaten'],
      ['2 eggs (100 g)', 100, 'g', 'eggs'], ['1 avocado (200 g), sliced', 200, 'g', 'avocado'], ['1 Apfel (150 g)', 150, 'g', 'Apfel'], ['3 grosse Kartoffeln (ca. 600 g)', 600, 'g', 'Kartoffeln'], ['2 yaourts (125 g)', 250, 'g', 'yaourts'],
      ['4 slices (100 g) bacon', 100, 'g', 'bacon'], ['2 Becher (à 200 g) Rahm', 400, 'g', 'Rahm'], ['1 litre (4 cups) vegetable stock', 1000, 'ml', 'vegetable stock'], ['1 (3 lb) pork shoulder', 3, 'lb', 'pork shoulder'],
    ]
    for (const [line, amount, unit, food] of LINES) expect(parseIngredientLine(line), line).toMatchObject({ amount, unit, food })
  })
  it('reads cc as millilitres, except the small French spoon', () => {
    expect(parseIngredientLine('1 cc de sel', 'fr')).toMatchObject({ amount: 1, unit: 'tsp', food: 'sel' })
    expect(parseIngredientLine('3 cc de aceite', 'es')).toMatchObject({ amount: 3, unit: 'ml' })
    for (const line of ['200 cc de leche', '200cc 牛奶', '200cc牛奶']) expect(parseIngredientLine(line), line).toMatchObject({ amount: 200, unit: 'ml' })
  })
  it('keeps names that start like a pack or a cup', () => {
    for (const [line, food] of [['100 g pack choi', 'pack choi'], ['200 g head cheese', 'head cheese'], ['2 rib eye steaks', 'rib eye steaks'], ['2 cube steaks', 'cube steaks'], ['uma xícara de chá verde', 'chá verde'], ['100 g de pan rallado', 'de pan rallado']] as const) expect(parseIngredientLine(line).food, line).toBe(food)
    expect(parseIngredientLine('1 cuillère à café')).toMatchObject({ amount: 1, unit: 'tsp', food: '' })
  })
  it('knows what comes out of a tin', () => {
    for (const [line, food] of [['1 tin (400 g) coconut milk', 'coconut milk'], ['1 boîte (400 g) de pois chiches', 'pois chiches'], ['1 can chickpeas', 'chickpeas'], ['2 Dosen (à 400 g) Tomaten', 'Tomaten']] as const) expect(parseIngredientLine(line), line).toMatchObject({ tin: true, food })
    expect(parseIngredientLine('400 g chickpeas').tin).toBeUndefined()
  })
  it('leaves out what a food is bought in, not a part of its name', () => {
    for (const [line, food] of [['1 bunch cilantro', 'cilantro'], ['3 stalks celery', 'celery'], ['1 Pck. Backpulver', 'Backpulver'], ['1 sachet de levure', 'levure'], ['1 Bund Petersilie', 'Petersilie'], ['100 g geriebener Käse', 'Käse']] as const) expect(parseIngredientLine(line).food, line).toBe(food)
    for (const [line, food] of [['100 g ribs', 'ribs'], ['1 packet', 'packet'], ['2 tins', 'tins'], ['100 g glass noodles', 'glass noodles']] as const) expect(parseIngredientLine(line).food, line).toBe(food)
  })
  it('understands Vietnamese units, classifiers and number words', () => {
    // the classifier (quả, tô, ...) is not part of the food's name: the count stays a count
    expect(parseIngredientLine('2 quả trứng')).toMatchObject({ amount: 2, unit: null, food: 'trứng' })
    expect(parseIngredientLine('1 tô phở bò')).toMatchObject({ amount: 1, unit: null, food: 'phở bò' })
    expect(parseIngredientLine('một quả chuối')).toMatchObject({ amount: 1, unit: null, food: 'chuối' })
    expect(parseIngredientLine('nửa cốc sữa')).toMatchObject({ amount: 0.5, unit: 'cup', food: 'sữa' })
    expect(parseIngredientLine('2 thìa canh dầu ô liu')).toMatchObject({ amount: 2, unit: 'tbsp', food: 'dầu ô liu' })
    expect(parseIngredientLine('1 thìa cà phê đường')).toMatchObject({ amount: 1, unit: 'tsp', food: 'đường' })
    expect(parseIngredientLine('200 g ức gà')).toMatchObject({ amount: 200, unit: 'g', food: 'ức gà' })
    // a classifier that starts a food's own name stays, and without a count nothing is dropped
    expect(parseIngredientLine('500 g trái cây')).toMatchObject({ amount: 500, unit: 'g', food: 'trái cây' })
    expect(parseIngredientLine('2 củ cải')).toMatchObject({ amount: 2, unit: null, food: 'củ cải' })
    expect(parseIngredientLine('1 củ sen')).toMatchObject({ amount: 1, food: 'củ sen' })
    expect(parseIngredientLine('trái cây')).toMatchObject({ amount: null, food: 'trái cây' })
    expect(parseIngredientLine('quả trứng')).toMatchObject({ amount: null, food: 'quả trứng' })
  })
  it.each([
    ['eine halbe Avocado', 0.5, 'Avocado'], ['eine halbe Portion Reis', 0.5, 'Reis'], ['ein halber Teller Spaghetti', 0.5, 'Spaghetti'], ['half a bowl of rice', 0.5, 'rice'], ['half an avocado', 0.5, 'avocado'],
    ['une demi-assiette de riz', 0.5, 'riz'], ['mezza mela', 0.5, 'mela'], ['a small bowl of rice', 1, 'rice'], ['ein grosser Teller Suppe', 1, 'Suppe'], ['a small apple', 1, 'apple'], ['half and half', null, 'half and half'],
  ])('halves and sizes: %s', (line, amount, food) => {
    expect(parseIngredientLine(line)).toMatchObject({ amount, unit: null, food })
  })
  it('understands Chinese units, classifiers and number words', () => {
    expect(parseIngredientLine('200克鸡胸肉')).toMatchObject({ amount: 200, unit: 'g', food: '鸡胸肉' })
    expect(parseIngredientLine('300毫升牛奶')).toMatchObject({ amount: 300, unit: 'ml', food: '牛奶' })
    expect(parseIngredientLine('2汤匙橄榄油')).toMatchObject({ amount: 2, unit: 'tbsp', food: '橄榄油' })
    expect(parseIngredientLine('一汤匙生抽')).toMatchObject({ amount: 1, unit: 'tbsp', food: '生抽' })
    expect(parseIngredientLine('半杯牛奶')).toMatchObject({ amount: 0.5, unit: 'cup', food: '牛奶' })
    // a Chinese pound (斤) is 500 g and a Chinese ounce (两) is 50 g
    expect(parseIngredientLine('一斤土豆')).toMatchObject({ amount: 500, unit: 'g', food: '土豆' })
    expect(parseIngredientLine('三两牛肉')).toMatchObject({ amount: 150, unit: 'g', food: '牛肉' })
    // the classifier (个, 片, ...) carries the count, it is not part of the food's name
    expect(parseIngredientLine('两个鸡蛋')).toMatchObject({ amount: 2, unit: null, food: '鸡蛋' })
    expect(parseIngredientLine('2个鸡蛋')).toMatchObject({ amount: 2, unit: null, food: '鸡蛋' })
    expect(parseIngredientLine('两片全麦面包')).toMatchObject({ amount: 2, unit: null, food: '全麦面包' })
    // cooking notes are not part of the name
    expect(parseIngredientLine('适量盐')).toMatchObject({ amount: null, unit: null, food: '盐' })
    // without a count nothing is stripped: "片状" is part of the name
    expect(parseIngredientLine('片状奶酪')).toMatchObject({ amount: null, food: '片状奶酪' })
    // a unit means the following character is the food, not a classifier
    expect(parseIngredientLine('200克包菜')).toMatchObject({ amount: 200, unit: 'g', food: '包菜' })
    expect(parseIngredientLine('2包菜')).toMatchObject({ amount: 2, unit: null, food: '包菜' })
    // a number-prefixed dish name is not a quantity
    expect(parseIngredientLine('三杯鸡')).toMatchObject({ amount: null, food: '三杯鸡' })
  })
  it('reads a Chinese amount after the food, notes and glued Latin units', () => {
    // the common Chinese order: food first, amount last
    expect(parseIngredientLine('鸡胸肉 200克')).toMatchObject({ amount: 200, unit: 'g', food: '鸡胸肉' })
    expect(parseIngredientLine('鸡胸肉200克')).toMatchObject({ amount: 200, unit: 'g', food: '鸡胸肉' })
    expect(parseIngredientLine('鸡胸肉（200克）')).toMatchObject({ amount: 200, unit: 'g', food: '鸡胸肉' })
    expect(parseIngredientLine('鸡胸肉 200g')).toMatchObject({ amount: 200, unit: 'g', food: '鸡胸肉' })
    expect(parseIngredientLine('200g鸡胸肉')).toMatchObject({ amount: 200, unit: 'g', food: '鸡胸肉' })
    expect(parseIngredientLine('200 ml牛奶')).toMatchObject({ amount: 200, unit: 'ml', food: '牛奶' })
    expect(parseIngredientLine('2勺橄榄油')).toMatchObject({ amount: 2, unit: 'tbsp', food: '橄榄油' })
    expect(parseIngredientLine('鸡蛋 2个')).toMatchObject({ amount: 2, unit: null, food: '鸡蛋' })
    // parenthetical notes are dropped, quantities are kept
    expect(parseIngredientLine('2个鸡蛋（大）')).toMatchObject({ amount: 2, unit: null, food: '鸡蛋' })
    // approximate words and fractions
    expect(parseIngredientLine('约200克鸡胸肉')).toMatchObject({ amount: 200, unit: 'g', food: '鸡胸肉' })
    expect(parseIngredientLine('200克左右鸡胸肉')).toMatchObject({ amount: 200, unit: 'g', food: '鸡胸肉' })
    expect(parseIngredientLine('1/2个洋葱')).toMatchObject({ amount: 0.5, unit: null, food: '洋葱' })
    // dish-name protection keeps the suffix and the tail amount
    expect(parseIngredientLine('三杯鸡 500克')).toMatchObject({ amount: 500, unit: 'g', food: '三杯鸡' })
    expect(parseIngredientLine('三杯鸡翅')).toMatchObject({ amount: null, food: '三杯鸡翅' })
  })
  it('reads Traditional Chinese (Taiwan) amounts the same way', () => {
    expect(parseIngredientLine('200克雞胸肉')).toMatchObject({ amount: 200, unit: 'g', food: '雞胸肉' })
    expect(parseIngredientLine('三十公克燕麥')).toMatchObject({ amount: 30, unit: 'g', food: '燕麥' })
    expect(parseIngredientLine('300 毫升鮮奶')).toMatchObject({ amount: 300, unit: 'ml', food: '鮮奶' })
    expect(parseIngredientLine('300cc豆漿')).toMatchObject({ amount: 300, unit: 'ml', food: '豆漿' })
    expect(parseIngredientLine('1公升水')).toMatchObject({ amount: 1000, unit: 'ml', food: '水' })
    expect(parseIngredientLine('1 大匙花生醬')).toMatchObject({ amount: 1, unit: 'tbsp', food: '花生醬' })
    expect(parseIngredientLine('兩湯匙橄欖油')).toMatchObject({ amount: 2, unit: 'tbsp', food: '橄欖油' })
    // classifiers in Traditional characters, and 兩 as the number two
    expect(parseIngredientLine('兩顆蛋')).toMatchObject({ amount: 2, unit: null, food: '蛋' })
    expect(parseIngredientLine('兩個雞蛋')).toMatchObject({ amount: 2, unit: null, food: '雞蛋' })
    expect(parseIngredientLine('雞蛋 2個')).toMatchObject({ amount: 2, unit: null, food: '雞蛋' })
    expect(parseIngredientLine('約200克雞胸肉')).toMatchObject({ amount: 200, unit: 'g', food: '雞胸肉' })
    // tens, and a half after the classifier or unit
    expect(parseIngredientLine('十二顆杏仁')).toMatchObject({ amount: 12, unit: null, food: '杏仁' })
    expect(parseIngredientLine('十顆杏仁')).toMatchObject({ amount: 10, unit: null, food: '杏仁' })
    expect(parseIngredientLine('半碗白飯')).toMatchObject({ amount: 0.5, unit: null, food: '白飯' })
    expect(parseIngredientLine('一個半貝果')).toMatchObject({ amount: 1.5, unit: null, food: '貝果' })
    expect(parseIngredientLine('一杯半鮮奶')).toMatchObject({ amount: 1.5, unit: 'cup', food: '鮮奶' })
    expect(parseIngredientLine('一顆半熟蛋')).toMatchObject({ amount: 1, unit: null, food: '半熟蛋' })
    expect(parseIngredientLine('200克半肥瘦肉')).toMatchObject({ amount: 200, unit: 'g', food: '半肥瘦肉' })
    expect(parseIngredientLine('1杯半脫脂牛奶')).toMatchObject({ amount: 1, unit: 'cup', food: '半脫脂牛奶' })
    // a number word that is part of a name is not an amount
    expect(parseIngredientLine('三明治')).toMatchObject({ amount: null, food: '三明治' })
    expect(parseIngredientLine('四季豆')).toMatchObject({ amount: null, food: '四季豆' })
    expect(parseIngredientLine('三杯雞')).toMatchObject({ amount: null, food: '三杯雞' })
    expect(parseIngredientLine('200克三杯雞')).toMatchObject({ amount: 200, unit: 'g', food: '三杯雞' })
    expect(parseIngredientLine('適量鹽')).toMatchObject({ amount: null, unit: null, food: '鹽' })
    // a decimal comma keeps its value next to Chinese
    expect(parseIngredientLine('0,5 kg 雞胸肉')).toMatchObject({ amount: 500, unit: 'g', food: '雞胸肉' })
    // long runs of whitespace or digits do not make the patterns backtrack for long
    const t0 = Date.now()
    parseIngredientLine('1' + ' '.repeat(50_000) + '蛋' + ' '.repeat(50_000) + '!')
    parseIngredientLine('雞胸肉' + ' '.repeat(50_000) + '200' + ' '.repeat(50_000) + 'x')
    parseIngredientLine('雞胸肉' + '1'.repeat(50_000) + 'x')
    expect(Date.now() - t0).toBeLessThan(500)
  })
})

describe('public fetch guard', () => {
  it('refuses private, loopback and link-local addresses, including IPv4 hidden in IPv6', () => {
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.159', '172.20.0.5', '169.254.169.254', '100.64.0.1', '::1', '::', 'fd12::1', 'fe80::1', 'fec0::1', '::ffff:192.168.0.1', '0.0.0.0',
      '::ffff:7f00:1', '::ffff:a00:1', '::7f00:1', '64:ff9b::7f00:1', '2002:7f00:1::1', '2002:c0a8:101::1', '::ffff:c0a8:101', 'not-an-ip'])
      expect(isPrivateAddress(ip), ip).toBe(true)
    for (const ip of ['93.184.216.34', '1.1.1.1', '2606:4700::1111', '::ffff:5db8:d822', '2002:5db8:d822::1']) expect(isPrivateAddress(ip), ip).toBe(false)
  })
  it('refuses private hosts in links before any connection', async () => {
    const { fetchPublicText } = await import('@/server/publicFetch')
    for (const u of ['http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]:3000/', 'http://localhost:3000/', 'http://router.home/', 'file:///etc/passwd', 'http://user:pw@example.com/'])
      await expect(fetchPublicText(u), u).rejects.toMatchObject({ status: 400 })
  })
})
