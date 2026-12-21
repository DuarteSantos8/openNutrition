import { describe, expect, it } from 'vitest'
import { unitOptions, unitWord } from '@/components/units'
import { translator } from '@/i18n/all'

const ptBR = translator('pt-BR')
const ptPT = translator('pt')

describe('portion words in Portuguese', () => {
  it('abbreviates cups and spoons the way Brazilian recipes do, with no plural', () => {
    expect(unitWord('1 cup', ptBR)).toBe('1 xíc.')
    expect(unitWord('2 cups', ptBR)).toBe('2 xíc.')
    expect(unitWord('1 tbsp', ptBR)).toBe('1 col. sopa')
    expect(unitWord('2 tablespoons', ptBR)).toBe('2 col. sopa')
    expect(unitWord('3 tsp', ptBR)).toBe('3 col. chá')
    expect(unitWord('1 cup, chopped', ptBR)).toBe('1 xíc., picado')
  })

  it('puts the size after the noun, in its gender and number', () => {
    expect(unitWord('1 large egg', ptBR)).toBe('1 ovo grande')
    expect(unitWord('2 large eggs', ptBR)).toBe('2 ovos grandes')
    expect(unitWord('1 medium slice', ptBR)).toBe('1 fatia média')
    expect(unitWord('1 small bowl', ptBR)).toBe('1 tigela pequena')
    expect(unitWord('1 whole fruit', ptBR)).toBe('1 fruta inteira')
    // a size on its own, or before a word it does not know, stays where it is
    expect(unitWord('1 medium (182g)', ptBR)).toBe('1 médio (182g)')
  })

  it('translates whole words only, so brand names stay', () => {
    expect(unitWord('1 reference serving', ptBR)).toBe('1 porção de referência')
    expect(unitWord('Barcelona 1 can', ptBR)).toBe('Barcelona 1 lata')
  })

  it('names the spoon and cup units in the picker', () => {
    const labels = unitOptions({ basisUnit: 'ml', servings: [] } as never, ptBR, false).map((u) => u.label)
    expect(labels).toEqual(expect.arrayContaining(['ml', 'l', 'xíc.', 'col. sopa', 'col. chá', 'fl oz']))
  })

  it('leaves other languages as they were', () => {
    expect(unitWord('1 large egg', translator('en'))).toBe('1 large egg')
    expect(unitWord('1 cup', translator('de'))).toBe('1 Tasse')
  })

  it('gives European Portuguese its own words, in the same order', () => {
    expect(unitWord('1 cup', ptPT)).toBe('1 chávena')
    expect(unitWord('2 cups', ptPT)).toBe('2 chávenas')
    expect(unitWord('1 tbsp', ptPT)).toBe('1 c. sopa')
    expect(unitWord('2 tsp', ptPT)).toBe('2 c. chá')
    expect(unitWord('1 small bowl', ptPT)).toBe('1 taça pequena')
    expect(unitWord('1 large egg', ptPT)).toBe('1 ovo grande')
    expect(unitWord('1 container', ptPT)).toBe('1 embalagem')
    const labels = unitOptions({ basisUnit: 'ml', servings: [] } as never, ptPT, false).map((u) => u.label)
    expect(labels).toEqual(expect.arrayContaining(['chávena', 'c. sopa', 'c. chá']))
  })

  it('keeps the plural of every noun', () => {
    expect(unitWord('2 containers', ptBR)).toBe('2 potes')
    expect(unitWord('2 packages', ptBR)).toBe('2 pacotes')
    expect(unitWord('3 cloves', ptBR)).toBe('3 dentes')
    expect(unitWord('2 reference servings', ptBR)).toBe('2 porções de referência')
    expect(unitWord('2 containers', ptPT)).toBe('2 embalagens')
    expect(unitWord('2 packets', ptPT)).toBe('2 embalagens')
    expect(unitWord('3 cloves', ptPT)).toBe('3 dentes')
  })

  it('agrees a size with porção, which is feminine, in both languages', () => {
    for (const t of [ptBR, ptPT]) {
      expect(unitWord('1 medium serving', t)).toBe('1 porção média')
      expect(unitWord('2 small servings', t)).toBe('2 porções pequenas')
    }
  })

  it('moves a size after an abbreviation too, with its period, in the number the English had', () => {
    expect(unitWord('1 small cup', ptBR)).toBe('1 xíc. pequena')
    expect(unitWord('2 large cups', ptBR)).toBe('2 xíc. grandes')
    expect(unitWord('1 large tbsp', ptBR)).toBe('1 col. sopa grande')
    expect(unitWord('1 large tbsp', ptPT)).toBe('1 c. sopa grande')
    expect(unitWord('1 small cup', ptPT)).toBe('1 chávena pequena')
    // the gender follows the country's word: a Brazilian pote, a Portuguese embalagem
    expect(unitWord('1 small container', ptBR)).toBe('1 pote pequeno')
    expect(unitWord('1 small container', ptPT)).toBe('1 embalagem pequena')
  })

  it('takes the number of tbsp and tsp from the amount, as English writes them alike for one and for two', () => {
    expect(unitWord('2 large tbsp', ptBR)).toBe('2 col. sopa grandes')
    expect(unitWord('2 large tbsp', ptPT)).toBe('2 c. sopa grandes')
    expect(unitWord('3 small tsp', ptBR)).toBe('3 col. chá pequenas')
    expect(unitWord('1,5 large tbsp', ptBR)).toBe('1,5 col. sopa grandes')
    expect(unitWord('1 large tbsp', ptBR)).toBe('1 col. sopa grande')
    expect(unitWord('1/2 large tbsp', ptBR)).toBe('1/2 col. sopa grande')
    expect(unitWord('large tbsp', ptBR)).toBe('col. sopa grande')
    // spelled out, the English noun carries its number
    expect(unitWord('2 large tablespoons', ptBR)).toBe('2 col. sopa grandes')
    expect(unitWord('2 large eggs', ptBR)).toBe('2 ovos grandes')
  })

  it('reads fractions and mixed numbers before tbsp and tsp', () => {
    expect(unitWord('3/2 large tbsp', ptBR)).toBe('3/2 col. sopa grandes')
    expect(unitWord('1 1/2 large tbsp', ptBR)).toBe('1 1/2 col. sopa grandes')
    expect(unitWord('1 1/2 large tbsp', ptPT)).toBe('1 1/2 c. sopa grandes')
    expect(unitWord('1½ small tsp', ptBR)).toBe('1½ col. chá pequenas')
    expect(unitWord('½ small tsp', ptBR)).toBe('½ col. chá pequena')
    expect(unitWord('1/2 large tbsp', ptPT)).toBe('1/2 c. sopa grande')
    expect(unitWord('2/2 large tbsp', ptBR)).toBe('2/2 col. sopa grande')
    expect(unitWord('1 ½ large tbsp', ptBR)).toBe('1 ½ col. sopa grandes')
    expect(unitWord('1⅛ small tsp', ptBR)).toBe('1⅛ col. chá pequenas')
    expect(unitWord('⅞ small tsp', ptPT)).toBe('⅞ c. chá pequena')
    expect(unitWord('1,5½ large tbsp', ptBR)).toBe('1,5½ col. sopa grandes')
  })
})
