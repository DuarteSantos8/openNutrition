import { expect, it } from 'vitest'
import { respell } from '@/modules/foods/terms'

it.each([
  ['aple', 'en', 'apple'], ['bred', 'en', 'bread'], ['tomto', 'en', 'tomato'], ['buter', 'en', 'butter'], ['yogrt', 'en', 'yogurt'], ['chiken', 'en', 'chicken'], ['bannana', 'en', 'banana'], ['mikl', 'en', 'milk'],
  ['kartofel', 'de', 'kartoffel'], ['tomatte', 'de', 'tomate'], ['fromge', 'fr', 'fromage'], ['tomatte', 'it', 'tomate'],
])('%s (%s) means %s', (typed, locale, word) => expect(respell(typed, locale)).toBe(word))

it('leaves known words, short ones, far ones and other scripts alone', () => {
  for (const [w, l] of [['apple', 'en'], ['mlk', 'en'], ['skyr', 'en'], ['oatly', 'en'], ['quinoa', 'en'], ['kase', 'de'], ['pane', 'it'], ['uova', 'it'], ['pomo', 'vi'], ['苹果', 'zh-Hans'], ['2%', 'en'], ['constructor', 'en']]) expect(respell(w, l), w).toBeNull()
})
