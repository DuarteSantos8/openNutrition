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
})
