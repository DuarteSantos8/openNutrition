import { describe, expect, it } from 'vitest'
import { CHAT_LINK_MAX, chatLinks, estimatePrompt, parseEstimate } from '@/lib/aiText'

describe('estimate with AI (quick entry)', () => {
  it('puts the meal and the language in the prompt', () => {
    const p = estimatePrompt('Italian', ' pizza e birra ')
    expect(p).toContain('Write the name in Italian.')
    expect(p.endsWith('Meal: pizza e birra')).toBe(true)
  })
  it('reads the JSON the prompt asks for, fenced or not', () => {
    const json = '{"name":"Pizza e birra","kcal":1050,"protein_g":38,"carbs_g":140,"fat_g":35,"alcohol_g":13}'
    for (const text of [json, '```json\n' + json + '\n```', 'Ecco la stima:\n```json\n' + json + '\n```\nSpero sia utile']) {
      expect(parseEstimate(text)).toEqual({ name: 'Pizza e birra', grams: null, nutrients: { energy: 1050, protein: 38, carbohydrate: 140, fat: 35, alcohol: 13 }, skipped: 0 })
    }
  })
  it('adds up an answer that lists foods one by one', () => {
    const r = parseEstimate('- Pizza (350 g): 900 kcal, 30 g protein, 120 g carbs, 30 g fat\n- Birra (330 ml): 140 kcal, 1 g protein, 12 g carbs, 0 g fat, 13 g alcohol')
    expect(r?.nutrients).toEqual({ energy: 1040, protein: 31, carbohydrate: 132, fat: 30, alcohol: 13 })
    expect(r?.name).toBe('Pizza, Birra')
  })
  it('gives energy from the macros when the answer has none', () => {
    expect(parseEstimate('{"name":"x","protein_g":10,"carbs_g":10,"fat_g":10,"alcohol_g":10}')?.nutrients.energy).toBe(240)
  })
  it('is null for text that is not an estimate', () => {
    expect(parseEstimate('non so aiutarti')).toBeNull()
    expect(parseEstimate('')).toBeNull()
  })
  it('reads JSON after a sentence of introduction, without a code block', () => {
    expect(parseEstimate('Here is the estimate:\n{"name":"Pizza","kcal":900}')?.nutrients).toEqual({ energy: 900 })
    expect(parseEstimate('Ecco (vedi [1]) la stima: {"name":"Pizza","kcal":900,"protein_g":30} Buon appetito')?.nutrients).toEqual({ energy: 900, protein: 30 })
  })
  it('does not count a total row next to the foods twice', () => {
    const list = '[{"name":"Pizza","kcal":900},{"name":"Beer","kcal":140},{"name":"Total","kcal":1040}]'
    expect(parseEstimate(list)?.nutrients.energy).toBe(1040)
    expect(parseEstimate('- Pizza: 900 kcal\n- Birra: 140 kcal\n- Totale: 1040 kcal')?.nutrients.energy).toBe(1040)
    // a total on its own is the meal
    expect(parseEstimate('{"name":"Total","kcal":700}')?.nutrients.energy).toBe(700)
  })
  it('says how many rows were left out of the sum', () => {
    expect(parseEstimate('- Pizza (350 g): 900 kcal, 30 g protein\n- Mystery sauce: about 3 spoons')).toMatchObject({ skipped: 1, nutrients: { energy: 900 } })
    expect(parseEstimate('- Pizza: 900 kcal\n- Birra: 140 kcal\nTotal: 1040 kcal')?.skipped).toBe(0)
    const many = Array.from({ length: 42 }, (_, i) => `- Food ${i}: 10 kcal`).join('\n')
    expect(parseEstimate(many)).toMatchObject({ skipped: 2, nutrients: { energy: 400 } })
    expect(parseEstimate('{"name":"x","kcal":5}')?.skipped).toBe(0)
  })
})

describe('chat links', () => {
  it('open ChatGPT and Claude with the prompt typed in', () => {
    const l = chatLinks('Estimate: pasta & ragù')
    expect(l.map((x) => x.id)).toEqual(['chatgpt', 'claude'])
    expect(l[0].url).toBe('https://chatgpt.com/?q=Estimate%3A%20pasta%20%26%20rag%C3%B9')
    expect(l[1].url.startsWith('https://claude.ai/new?q=Estimate%3A')).toBe(true)
  })
  it('are left out when the encoded prompt is too long or empty', () => {
    expect(chatLinks('à'.repeat(CHAT_LINK_MAX / 6 + 1))).toEqual([])
    expect(chatLinks('   ')).toEqual([])
  })
})
