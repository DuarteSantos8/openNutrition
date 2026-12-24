import { describe, expect, it } from 'vitest'
import { aiPrompt, dayText, mealPrompt, parsePasted, sumPasted } from '@/lib/aiText'

describe('pasting an AI answer', () => {
  it('reads our own line format', () => {
    expect(parsePasted('- Oats (60 g): 228 kcal, 10 g protein, 40 g carbs, 4 g fat, 6 g fibre')).toEqual([
      { name: 'Oats', grams: 60, nutrients: { energy: 228, protein: 10, carbohydrate: 40, fat: 4, fibre: 6 } },
    ])
  })
  it('reads the loose Discord example', () => {
    const [i] = parsePasted('Costco samples: (136 calories, 6.5protein, 5.8g carbs, 14.5g fat)')!
    expect(i.name).toBe('Costco samples')
    expect(i.nutrients).toEqual({ energy: 136, protein: 6.5, carbohydrate: 5.8, fat: 14.5 })
  })
  it('keeps saturated fat apart from fat, and reads kJ and decimal commas', () => {
    const [i] = parsePasted('Cheese - 1650 kJ, 25,5 g fat, 16 g saturated fat, 24 g protein')!
    expect(i.nutrients).toEqual({ energy: 394, fat: 25.5, saturated_fat: 16, protein: 24 })
  })
  it('skips headings and summary lines, also those of a copied day', () => {
    const text = '# openNutrition, Monday\n# Eaten: 1800 kcal, 100 g protein\n\nBreakfast\n- Egg (50 g): 72 kcal, 6.3 g protein, 0.4 g carbs, 4.8 g fat\nTotal: 72 kcal'
    expect(parsePasted(text)!.map((i) => i.name)).toEqual(['Egg'])
  })
  it('works out energy from the macros when only those are given', () => {
    expect(parsePasted('Chicken: 30 g protein, 0 g carbs, 3 g fat')![0].nutrients.energy).toBe(147)
  })
  it('reads JSON: fenced, wrapped in an object, with other key names', () => {
    const fenced = 'Here you go:\n```json\n[{"food":"Rice","grams":150,"calories":195,"protein_g":4,"carbs_g":42,"fat_g":0.4}]\n```'
    expect(parsePasted(fenced)).toEqual([{ name: 'Rice', grams: 150, nutrients: { energy: 195, protein: 4, carbohydrate: 42, fat: 0.4 } }])
    const wrapped = '{"items":[{"name":"Apple","nutrients":{"kcal":95,"fiber":"4.4 g"}}]}'
    expect(parsePasted(wrapped)).toEqual([{ name: 'Apple', grams: null, nutrients: { energy: 95, fibre: 4.4 } }])
  })
  it('reads a CSV with a header row', () => {
    const csv = 'name;kcal;protein;carbs;fat\nToast;80;3;15;1\nButter;72;0;0;8'
    expect(parsePasted(csv)!.map((i) => [i.name, i.nutrients.energy])).toEqual([['Toast', 80], ['Butter', 72]])
  })
  it('reads thousands as thousands, in lines and in JSON; grams stay as written', () => {
    for (const kcal of ['1,200', '1.200', '1200']) expect(parsePasted(`- Pizza: ${kcal} kcal, 6.5 g fat`)?.[0].nutrients).toEqual({ energy: 1200, fat: 6.5 })
    expect(parsePasted('- Pizza: 5,020 kJ, 1,150 mg sodium')?.[0].nutrients).toEqual({ energy: 1200, sodium: 1150 })
    expect(parsePasted('{"name":"Pizza","kcal":"1,200","protein":"0.125"}')?.[0].nutrients).toEqual({ energy: 1200, protein: 0.1 })
    expect(parsePasted('- Tea: 0.125 kcal')?.[0].nutrients.energy).toBe(0.1)
  })
  it('reads alcohol, bold names, and JSON with a sentence around it', () => {
    expect(parsePasted('- **Wine** (150 ml): 125 kcal, 4 g carbs, 15 g alcohol')).toEqual([{ name: 'Wine', grams: 150, nutrients: { energy: 125, carbohydrate: 4, alcohol: 15 } }])
    expect(parsePasted('Here you go:\n{\n "name": "Pizza",\n "kcal": 900\n}\nEnjoy!')).toEqual([{ name: 'Pizza', grams: null, nutrients: { energy: 900 } }])
    expect(parsePasted('- Beer: 0 g protein, 10 g carbs, 0 g fat, 20 g alcohol')?.[0].nutrients.energy).toBe(180)
  })
  const one = (text: string) => {
    const r = parsePasted(text)
    expect(r, text).toHaveLength(1)
    return r![0]
  }
  const LASAGNE = { energy: 650, protein: 35, carbohydrate: 60, fat: 25 }

  it('thousands with a space, an apostrophe or a decimal part', () => {
    for (const n of ['1 200', '1\u202f200', '1\u00a0200', "1'200", '1’200', '1,200.4', '1.200,4']) expect(Math.round(one(`- Pizza: ${n} kcal`).nutrients.energy!), n).toBe(1200)
    expect(one('- Pizza: 5 020 kJ').nutrients.energy).toBe(1200)
  })
  it('a total under the foods is not eaten a second time, and counts when it stands alone', () => {
    const foods = '- Pasta: 400 kcal, 12 g protein\n- Sauce: 250 kcal, 8 g protein\n'
    for (const total of ['**Total: 650 kcal, 20 g protein**', 'Gesamt: 650 kcal', 'Au total : 650 kcal', 'Totale: 650 kcal', '合计：650 kcal', '- **Total for the meal:** 650 kcal, 20 g protein', 'Total (approx.): 650 kcal'])
      expect(sumPasted(parsePasted(foods + total)!).energy, total).toBe(650)
    expect(one('Total: 650 kcal, 20 g protein').nutrients).toEqual({ energy: 650, protein: 20 })
    expect(one('- Total yogurt (170 g): 90 kcal, 18 g protein').name).toBe('Total yogurt')
    expect(parsePasted('[{"name":"Pasta","kcal":400},{"name":"Sauce","kcal":250},{"name":"Total","kcal":650}]')).toHaveLength(2)
  })
  it('sentences around the line are no foods', () => {
    const line = '- Lasagne: 650 kcal, 35 g protein, 60 g carbs, 25 g fat'
    for (const t of [`Your meal has roughly 650 kcal. Here is the line:\n${line}`, `${line}\nNote: with extra olive oil add about 120 kcal.`, `${line}\nPer 100 g: 186 kcal, 10 g protein, 17 g carbs, 7 g fat`]) expect(one(t)).toMatchObject({ name: 'Lasagne', nutrients: LASAGNE })
    // a drink without macros in the list stays
    expect(parsePasted(`${line}\n- Black coffee: 2 kcal`)).toHaveLength(2)
  })
  it('reads tables: tabs, Markdown, quoted CSV, units in the title or the cells', () => {
    expect(sumPasted(parsePasted('Food\tCalories\tProtein (g)\nPasta\t400\t12\nBeef\t370\t30\nTotal\t770\t42')!)).toEqual({ energy: 770, protein: 42 })
    expect(parsePasted('Here it is:\n\n| Food | Calories | Protein |\n|---|---:|---:|\n| Pasta | 400 kcal | 12 g |\n| Beef | 370 kcal | 30 g |\n| **Total** | **770 kcal** | **42 g** |\n\nEnjoy!')).toEqual([
      { name: 'Pasta', grams: null, nutrients: { energy: 400, protein: 12 } },
      { name: 'Beef', grams: null, nutrients: { energy: 370, protein: 30 } },
    ])
    expect(one('name,kcal,protein,carbs,fat\nLasagne,"1,200",35,60,25').nutrients).toEqual({ ...LASAGNE, energy: 1200 })
    expect(one('Gericht;Energie (kcal);Eiweiss (g);Kohlenhydrate (g);Fett (g)\nLasagne;650;35;60;25')).toMatchObject({ name: 'Lasagne', nutrients: LASAGNE })
  })
  it('kJ next to kcal, whichever comes first', () => {
    for (const t of ['Pizza: Energy: 2720 kJ (650 kcal)', 'Pizza: 650 kcal / 2720 kJ', 'Pizza, energy 2720 kJ, protein 30 g']) expect(one(t).nutrients.energy, t).toBe(650)
    expect(one('{"name":"Pizza","energy":"2720 kJ"}').nutrients.energy).toBe(650)
  })
  it('one value per line is one food, with its title', () => {
    for (const t of ['**Lasagne**\n- Calories: 650 kcal\n- Protein: 35 g\n- Carbs: 60 g\n- Fat: 25 g', '### Lasagne\nEnergy: ~650 kcal\nProtein: 35 g\nCarbohydrates: 60 g\nFat: 25 g', 'Lasagne:\n* **Kalorien:** 650 kcal\n* **Eiweiß:** 35 g\n* **Kohlenhydrate:** 60 g\n* **Fett:** 25 g'])
      expect(one(t)).toMatchObject({ name: 'Lasagne', nutrients: LASAGNE })
    expect(one('Calories: 650 kcal\nProtein: 35 g')).toEqual({ name: 'Food', grams: null, nutrients: { energy: 650, protein: 35 } })
  })
  it('understands the words of the app’s languages, short ones, and either order', () => {
    for (const t of [
      '- Lasagne: 650 kcal, 35 g Eiweiss, 60 g Kohlenhydrate, 25 g Fett',
      '- Lasagne : 650 kcal, 35 g de protéines, 60 g de glucides, 25 g de lipides',
      '- Lasagne: 650 kcal, 35 g di proteine, 60 g di carboidrati, 25 g di grassi',
      '- Lasagne: 650 kcal, 35 g de proteínas, 60 g de carbohidratos, 25 g de grasas',
      '- Lasagne: 650 kcal, 35 g de proteína, 60 g de hidratos de carbono, 25 g de gordura',
      '- Lasagne: 650 kcal, 35 g chất đạm, 60 g tinh bột, 25 g chất béo',
      '- Lasagne：650 kcal，蛋白质 35 g，碳水化合物 60 g，脂肪 25 g',
      'Lasagne: 650 kcal | P: 35 g | C: 60 g | F: 25 g',
      'Lasagne 650 kcal Protein 35 g Carbs 60 g Fat 25 g',
      'Lasagne - 650 calories (35g protein, 60g carbs, 25g fat)',
    ]) expect(one(t), t).toMatchObject({ name: 'Lasagne', nutrients: LASAGNE })
    expect(one('Protein 50 g bar: 180 kcal, 20 g protein').nutrients).toEqual({ energy: 180, protein: 20 })
    expect(one('- Meal with rice: 650 kcal, 20 g protein').name).toBe('Meal with rice')
    expect(one('- Summer rolls: 250 kcal').name).toBe('Summer rolls')
  })
  it('a line inside a code block counts; the question itself does not', () => {
    expect(one('```\n- Lasagne: 650 kcal, 35 g protein, 60 g carbs, 25 g fat\n```').nutrients).toEqual(LASAGNE)
    for (const p of [mealPrompt('English', 'Burger 540 kcal and fries'), `${aiPrompt('English')} burger 540 kcal`]) expect(parsePasted(p)).toBeNull()
    expect(one(`${mealPrompt('English', 'Lasagne')}\n\n- Lasagne: 650 kcal, 35 g protein, 60 g carbs, 25 g fat`).nutrients).toEqual(LASAGNE)
  })
  it('either order in one line, words between, and grams written out', () => {
    for (const t of [
      '- Lasagne: 650 kcal, 35 g protein, carbs 60 g, fat 25 g',
      '- Lasagne: 650 kcal, protein 35 g, 60 g carbs, 25 g fat',
      '- Lasagne: 650 kcal, 35 g high-quality protein, 60 g carbs, 25 g fat',
      '- Lasagne: 650 kcal, ~35 g of animal protein, 60 g of carbs, 25 g fat',
      '- Lasagne: 650 kcal, 35 grams protein, 60 grams of carbs, 25 gr fat',
      '- Lasagne: 650 kcal, 35 Gramm Eiweiss, 60 Gramm Kohlenhydrate, 25 Gramm Fett',
      '- Lasagne : 650 kcal, 35 grammes de protéines, 60 grammes de glucides, 25 grammes de lipides',
      '- Lasagne: 650 kcal; protein: 35 g; carbs: 60 g; fat: 25 g',
      '**Lasagne** (~400 g)\nCalories: 650 kcal\nProtein: 35 g | Carbs: 60 g | Fat: 25 g',
      '**Lasagne**\n- Calories: 650 kcal (about a third of your day)\n- Protein: 35 g (mostly from the beef, cheese)\n- Carbs: 60 g\n- Fat: 25 g',
      'Lasagne\nCalories: 650\nMacros: 35 g protein, 60 g carbs, 25 g fat',
      'Lasagne\n650 kcal\n35 g protein\n60 g carbs\n25 g fat',
      '**Lasagne**\n\n| Nutrient | Amount |\n|---|---|\n| Calories | 650 kcal |\n| Protein | 35 g |\n| Carbs | 60 g |\n| Fat | 25 g |',
      'Lasagne: 600-650 kcal, protein: 30-35 g, 55–60 g carbs, 25 g fat',
    ]) expect(one(t), t).toMatchObject({ name: 'Lasagne', nutrients: LASAGNE })
    expect(one('- Soup: 300 kcal, 10 g protein, 8 g fat, sodium 1,250 mg, alcohol: 0 g').nutrients).toEqual({ energy: 300, protein: 10, fat: 8, sodium: 1250, alcohol: 0 })
    expect(one('**Lasagne**\n- Calories: 650 kcal\n- Fat: 25 g\n- of which saturated: 12 g\n- Fibre: 6 g').nutrients).toEqual({ energy: 650, fat: 25, saturated_fat: 12, fibre: 6 })
    expect(one('| Calories | Protein | Carbs | Fat |\n|---|---|---|---|\n| 650 | 35 g | 60 g | 25 g |')).toMatchObject({ name: 'Food', nutrients: LASAGNE })
    expect(one('100 calorie pack crackers: 100 kcal, 2 g protein').name).toBe('100 calorie pack crackers')
  })
  it('foods without a bullet stay, other words for the whole meal do not count again', () => {
    for (const t of ['Pasta: 400 kcal, 12 g protein, 70 g carbs, 5 g fat\nButter: 74 kcal, 8 g fat', '☕ Espresso: 3 kcal\n🥐 Croissant: 270 kcal, 5 g protein, 31 g carbs, 14 g fat', 'Pasta: 400 kcal\nSauce: 250 kcal\nEstimated total: 650 kcal', '- Pasta: 400 kcal\n- Sauce: 250 kcal\n**Whole meal:** 650 kcal', 'Pasta: 400 kcal\nSauce: 250 kcal\nGesamte Mahlzeit: 650 kcal']) expect(parsePasted(t), t).toHaveLength(2)
  })
  it('what somebody would type to look up foods stays a description', () => {
    for (const t of ['fat free yoghurt 200 g, protein bar 50 g', 'energy bar 40 g', 'low fat quark 250 g and 1 scoop protein powder 30 g', 'protein pudding 200 g, low carb bar 35 g', 'an energy ball 25 g and a coffee', 'Red Bull energy drink 1 can', '1 Energie Riegel 40 g', 'barretta energia 40 g', 'calorie counted lunch 1 portion', '200 g yoghurt, whey protein 30 g', 'whey protein 30 g', '2 protein bars', '3 Protein Riegel und 1 Banane', 'Eiweiss 3 Stück', '2 fat sausages and 1 beer', 'C 3 bars and F 1 thing', '300 ml milk 3.5% fat', '2 eggs, 200 g skyr and 1 banana', 'Fettuccine 200 g; 1 Glas Wein', '200 g Magerquark (0.2 % Fett), 30 g Eiweisspulver', 'yaourt sans sucre 125 g, 2 œufs', '100 g 糖醋里脊, 1 碗米饭'])
      expect(parsePasted(t), t).toBeNull()
  })
  it('long and odd text is read quickly', () => {
    for (const c of [' ', '(', '-', '~', '*', '\u00a0', '9', '1,', '```  ', 'a ', '|', '\t', 'g 1 ']) {
      const at = performance.now()
      parsePasted(`Soup${c.repeat(30_000 / c.length)}x: 200 kcal`)
      expect(performance.now() - at, JSON.stringify(c)).toBeLessThan(1500)
    }
  })
  it('adds several foods up to one, without making up what one of them lacks', () => {
    expect(sumPasted(parsePasted('- Rice: 200 kcal, 4 g protein, 1 g fibre\n- Curry: 400.4 kcal, 20 g protein')!)).toEqual({ energy: 600.4, protein: 24 })
  })
  it('the prompt for a whole meal carries the description, and its form reads back', () => {
    const p = mealPrompt('German', 'Lasagne,\n big plate')
    expect(p.endsWith('My meal: Lasagne, big plate')).toBe(true)
    expect(parsePasted(p.split('\n').find((l) => l.startsWith('- Name'))!)?.[0].nutrients).toEqual({ energy: 0, protein: 0, carbohydrate: 0, fat: 0, fibre: 0, alcohol: 0 })
    expect(mealPrompt('German', ' ').endsWith('My meal:')).toBe(true)
  })
  it('leaves ordinary descriptions alone', () => {
    for (const t of ['2 eggs, a banana and 200 g skyr', 'pizza', '', '200 g chicken']) expect(parsePasted(t)).toBeNull()
  })
})

describe('copying a day', () => {
  const text = dayText({
    title: 'Monday 7 December 2026',
    meals: [
      { name: 'Breakfast', entries: [{ name: 'Oats', amount: '60 g', nutrients: { energy: 228.4, protein: 10.04, carbohydrate: 40, fat: 4 } }] },
      { name: 'Lunch', entries: [] },
    ],
    totals: { energy: 228.4, protein: 10.04 },
    targets: { energy: 2200, protein: 150, water: 2500 },
    waterMl: 1200,
    note: 'Slept badly',
  })
  it('says what was eaten, per meal, with targets and totals', () => {
    expect(text).toBe(
      [
        '# openNutrition, Monday 7 December 2026',
        '# Targets: 2200 kcal, 150 g protein, 2.5 l water',
        '# Eaten: 228 kcal, 10 g protein, 1.2 l water',
        '',
        'Breakfast',
        '- Oats (60 g): 228 kcal, 10 g protein, 40 g carbs, 4 g fat',
        '',
        '# Note: Slept badly',
      ].join('\n'),
    )
  })
  it('pastes back in as the same foods', () => {
    expect(parsePasted(text)).toEqual([{ name: 'Oats', grams: 60, nutrients: { energy: 228, protein: 10, carbohydrate: 40, fat: 4 } }])
  })
  it('the prompt asks for exactly that line format', () => {
    const p = aiPrompt('German')
    expect(p).toContain('- Name (amount in g): 000 kcal, 00 g protein, 00 g carbs, 00 g fat, 0 g fibre')
    expect(p).toContain('Write the names in German.')
  })
})
