// What people type every day has an English name to look for: these found nothing, or something else.
import { describe, expect, it } from 'vitest'
import { searchKey } from '@/modules/foods/text'
import { englishFor, englishNames } from '@/modules/foods/terms'

describe('everyday dishes', () => {
  it.each([
    ['de', 'Gulasch', 'stew beef'], ['de', 'Fischstäbchen', 'fish sticks'], ['de', 'Milchreis', 'pudding rice'], ['de', 'Birchermüesli', 'muesli'], ['de', 'Erdbeerkonfitüre', 'jam'], ['de', 'Himbeermarmelade', 'jam'], ['de', 'Semmelknödel', 'dumpling'],
    ['fr', 'riz au lait', 'pudding rice'], ['fr', 'confiture de fraises', 'jam'], ['it', 'uovo sodo', 'egg whole cooked hard boiled'], ['it', 'caffè latte', 'coffee latte'],
    ['es', 'tortilla de patatas', 'egg omelet potatoes'], ['es', 'merluza', 'whiting'], ['pt', 'ovo mexido', 'egg scrambled'], ['pt', 'torrada', 'bread toasted'], ['pt', 'pão francês', 'roll french'], ['de', 'Ahornsirup', 'syrups maple'], ['fr', 'sirop d’érable', 'syrups maple'], ['it', 'sciroppo d’acero', 'syrups maple'], ['de', 'Pizza Margherita', 'pizza cheese'], ['de', 'Pelati', 'tomatoes canned'], ['de', 'Penne', 'pasta'],
  ])('%s %s', (locale, typed, english) => expect(englishFor(searchKey(typed), locale)).toContain(english))
  it.each([['strawberry jam', 'jam'], ['pb&j', 'peanut butter and jelly'], ['overnight oats', 'oatmeal']])('en %s', (typed, english) => expect([...englishNames(searchKey(typed)), ...englishFor(searchKey(typed), 'en')]).toContain(english))
})
