// Display names for supplement rows: a name stored on the row (C), else the common dictionary
// (B), else the English source. B translates a product name only when the dictionary knows it.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { formName, ingredientName, supplementName } from '@/lib/supplements/names'

describe('supplement ingredient names', () => {
  it('keeps the protein source apart in Simplified Chinese', () => {
    expect(ingredientName({ name: 'Whey Protein Isolate' }, 'zh-Hans')).toBe('分离乳清蛋白粉')
    expect(ingredientName({ name: 'Micellar Casein' }, 'zh-Hans')).toBe('胶束酪蛋白粉')
    expect(ingredientName({ name: 'Soy Protein Isolate' }, 'zh-Hans')).toBe('大豆分离蛋白粉')
    expect(ingredientName({ name: 'Yeast Protein' }, 'zh-Hans')).toBe('酵母蛋白粉')
    expect(ingredientName({ name: 'Pea Protein' }, 'zh-Hans')).toBe('豌豆蛋白粉')
    expect(ingredientName({ name: 'Whey Protein Isolate' }, 'zh-Hant')).toBe('分離乳清蛋白粉')
    expect(ingredientName({ name: 'Micellar Casein' }, 'zh-Hant')).toBe('膠束酪蛋白粉')
  })

  it('reads common nutrients and the Traditional script', () => {
    expect(ingredientName({ name: 'Vitamin D' }, 'zh-Hans')).toBe('维生素 D')
    expect(ingredientName({ name: 'Fish Oil' }, 'zh-Hans')).toBe('鱼油')
    expect(ingredientName({ name: 'Fish Oil' }, 'zh-Hant')).toBe('魚油')
    expect(ingredientName({ name: 'Calcium' }, 'zh-Hant')).toBe('鈣')
  })

  it('falls back to the source name when the dictionary does not know it', () => {
    expect(ingredientName({ name: 'Mystery herb' }, 'zh-Hans')).toBe('Mystery herb')
    expect(ingredientName({ name: 'Whey Protein Isolate' }, 'en')).toBe('Whey Protein Isolate')
  })

  it('does not treat Object.prototype names as dictionary entries', () => {
    expect(ingredientName({ name: 'constructor' }, 'zh-Hans')).toBe('constructor')
    expect(ingredientName({ name: 'Magnesium (constructor)' }, 'zh-Hans')).toBe('镁（constructor）')
    expect(ingredientName({ name: 'Magnesium (as constructor)' }, 'zh-Hans')).toBe('镁（as constructor）')
    expect(supplementName({ name: 'constructor' }, 'zh-Hans')).toBe('constructor')
  })

  it('prefers a translation stored on the row (the C path)', () => {
    expect(ingredientName({ name: 'Whey Protein Isolate', names: { 'zh-Hans': '分离乳清蛋白' } }, 'zh-Hans')).toBe('分离乳清蛋白')
  })

  it('translates the nutrition-fact rows DSLD stores', () => {
    expect(ingredientName({ name: 'Calories' }, 'zh-Hans')).toBe('能量')
    expect(ingredientName({ name: 'Total Fat' }, 'zh-Hans')).toBe('总脂肪')
    expect(ingredientName({ name: 'Cholesterol' }, 'zh-Hans')).toBe('胆固醇')
    expect(ingredientName({ name: 'Total Carbohydrates' }, 'zh-Hans')).toBe('总碳水化合物')
    expect(ingredientName({ name: 'Total Sugars' }, 'zh-Hans')).toBe('总糖')
    expect(ingredientName({ name: 'Dietary Fiber' }, 'zh-Hans')).toBe('膳食纤维')
    expect(ingredientName({ name: 'Total Fat' }, 'zh-Hant')).toBe('總脂肪')
  })

  it('translates the B-vitamin names the labels actually use', () => {
    expect(ingredientName({ name: 'Thiamine' }, 'zh-Hans')).toBe('维生素 B1')
    expect(ingredientName({ name: 'Riboflavin' }, 'zh-Hans')).toBe('维生素 B2')
    expect(ingredientName({ name: 'Niacin' }, 'zh-Hans')).toBe('烟酸')
    expect(ingredientName({ name: 'Folic Acid' }, 'zh-Hans')).toBe('叶酸')
    expect(ingredientName({ name: 'Biotin' }, 'zh-Hans')).toBe('生物素')
    expect(ingredientName({ name: 'Pantothenic Acid' }, 'zh-Hans')).toBe('泛酸')
  })

  it('translates common parenthetical qualifiers', () => {
    expect(ingredientName({ name: 'Magnesium citrate (trimagnesium dicitrate, anhydrous)' }, 'zh-Hans')).toBe('柠檬酸镁（二柠檬酸三镁，无水）')
    expect(ingredientName({ name: 'Magnesium (as magnesium citrate)' }, 'zh-Hans')).toBe('镁（以柠檬酸镁形式）')
    expect(ingredientName({ name: 'Zinc gluconate (anhydrous)' }, 'zh-Hans')).toBe('葡萄糖酸锌（无水）')
    expect(ingredientName({ name: 'Magnesium citrate (trimagnesium dicitrate, anhydrous)' }, 'zh-Hant')).toBe('檸檬酸鎂（二檸檬酸三鎂，無水）')
    expect(ingredientName({ name: 'Magnesium oxide' }, 'zh-Hans')).toBe('氧化镁')
  })

  it('translates each comma-joined form and keeps unknown parts', () => {
    expect(formName('Brown Rice Protein, Pea Protein', null, 'zh-Hans')).toBe('糙米蛋白粉、豌豆蛋白粉')
    expect(formName('Mystery Form, Pea Protein', null, 'zh-Hans')).toBe('Mystery Form、豌豆蛋白粉')
    expect(formName('Brown Rice Protein, Pea Protein', { 'zh-Hans': '自定义' }, 'zh-Hans')).toBe('自定义')
    expect(formName('Magnesium citrate (trimagnesium dicitrate, anhydrous)', null, 'zh-Hans')).toBe('柠檬酸镁（二柠檬酸三镁，无水）')
    expect(formName('Whey Protein Isolate, Micellar Casein', null, 'zh-Hant')).toBe('分離乳清蛋白粉、膠束酪蛋白粉')
    expect(formName('Whey Protein Isolate, Micellar Casein', null, 'en')).toBe('Whey Protein Isolate, Micellar Casein')
  })
})

describe('supplement product names', () => {
  it('does not invent product translations in B', () => {
    expect(supplementName({ name: 'Optimal Creatine' }, 'zh-Hans')).toBe('Optimal Creatine')
  })

  it('uses the dictionary for a product name it knows (B)', () => {
    expect(supplementName({ name: 'Creatine Monohydrate' }, 'zh-Hans')).toBe('一水肌酸')
    expect(supplementName({ name: 'Fish Oil' }, 'zh-Hant')).toBe('魚油')
  })

  it('uses a stored name when there is one (the C path), including zh-TW for zh-Hant', () => {
    expect(supplementName({ name: 'Optimal Creatine', names: { 'zh-Hans': 'Optimal 肌酸' } }, 'zh-Hans')).toBe('Optimal 肌酸')
    expect(supplementName({ name: 'Optimal Creatine', names: { 'zh-TW': 'Optimal 肌酸' } }, 'zh-Hant')).toBe('Optimal 肌酸')
  })

  it('still renders an English snapshot name', () => {
    expect(supplementName({ name: '100% Whey Isolate Protein Chocolate Peppermint' }, 'zh-Hans')).toBe('100% Whey Isolate Protein Chocolate Peppermint')
  })
})

describe('seed C alignment', () => {
  it('keeps seed C aligned with the B dictionary for every ingredient key', () => {
    const seed = JSON.parse(readFileSync(new URL('../../seed/supplement-names-zh.json', import.meta.url), 'utf8')) as {
      supplements: Record<string, Record<string, string>>
      ingredients: Record<string, Record<string, string>>
    }
    for (const [key, names] of Object.entries(seed.ingredients)) {
      expect(ingredientName({ name: key }, 'zh-Hans'), key).toBe(names['zh-Hans'])
      expect(ingredientName({ name: key }, 'zh-Hant'), key).toBe(names['zh-Hant'])
    }
    expect(seed.supplements['258811']['zh-Hant']).toContain('味')
  })
})
