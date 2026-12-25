import { describe, expect, it } from 'vitest'
import en from '@/i18n/en'
import de from '@/i18n/de'
import fr from '@/i18n/fr'
import it_ from '@/i18n/it'
import es from '@/i18n/es'
import pt from '@/i18n/pt'
import vi from '@/i18n/vi'
import zh from '@/i18n/zh'
import zhHant from '@/i18n/zh-Hant'
import { translator } from '@/i18n'
import { intlLocale, localName, pickLocale } from '@/i18n/locales'

const PACKS = { de, fr, it: it_, es, pt, vi, 'zh-Hans': zh, 'zh-Hant': zhHant }

describe('translations', () => {
  for (const [lang, pack] of Object.entries(PACKS)) {
    it(`${lang} defines every English key, none empty, same placeholders`, () => {
      expect(Object.keys(pack).sort()).toEqual(Object.keys(en).sort())
      const vars = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join()
      for (const k of Object.keys(en) as (keyof typeof en)[]) {
        expect(pack[k].trim(), k).not.toBe('')
        expect(vars(pack[k]), `${lang} ${k}`).toBe(vars(en[k]))
      }
      expect(pack['meta.locale']).toBe(lang)
      expect(pack['weekday.short'].split(',')).toHaveLength(7)
    })
  }
  it('orders the Chinese weekdays Sunday first, as the supplement editor indexes them', () => {
    expect(zh['weekday.short']).toBe('周日,周一,周二,周三,周四,周五,周六')
  })
  it('interpolates and falls back to English for unknown locales', () => {
    expect(translator('de')('add.logged', { name: 'Hafer' })).toBe('Hafer eingetragen')
    expect(translator('fr')('add.logged', { name: 'Avoine' })).toBe('Avoine enregistré')
    expect(translator('xx')('common.save')).toBe('Save')
  })
  it('says one entry and two entries, in every language', () => {
    const say = (l: string, n: number | string) => translator(l)('dash.entries', { n })
    expect([say('en', 1), say('en', 2), say('en', 0), say('de', 1), say('de', '1'), say('de', 21), say('fr', 1), say('zh-Hans', 1)]).toEqual(['1 entry', '2 entries', '0 entries', '1 Eintrag', '1 Eintrag', '21 Einträge', '1 entrée', '1 个记录项'])
    expect(translator('de')('import.summary', { n: 1, days: 1, w: 0, from: 'a', to: 'b' })).toBe('1 Eintrag an 1 Tag und 0 Wägungen, a bis b.')
    expect([translator('fr')('dash.entries', { n: 0 }), translator('es')('dash.entries', { n: 0 })]).toEqual(['0 entrée', '0 entradas'])
    // every choice is complete and picks by a value the text also shows
    for (const [lang, pack] of Object.entries({ en, ...PACKS }))
      for (const [k, v] of Object.entries(pack)) {
        for (const m of v.matchAll(/\{(\w+)\|/g)) expect(v, `${lang} ${k}`).toContain(`{${m[1]}}`)
        expect(v.replace(/\{(\w+)\|[^|{}]+\|[^|{}]+\}/g, '').includes('|'), `${lang} ${k}`).toBe(false)
      }
  })
  it('uses no em dashes in UI copy', () => {
    for (const pack of [en, ...Object.values(PACKS)]) for (const [k, v] of Object.entries(pack)) expect(v.includes('—'), k).toBe(false)
  })
  it('picks the first browser language we speak, with Swiss formats for the Swiss languages', () => {
    expect(pickLocale(['it-CH', 'de-CH'])).toBe('it')
    expect(pickLocale('pt-BR,pt;q=0.9,en;q=0.8')).toBe('pt')
    expect(pickLocale('vi-VN,vi;q=0.9,en;q=0.8')).toBe('vi')
    expect(pickLocale('zh-CN,zh;q=0.9,en;q=0.8')).toBe('zh-Hans')
    expect(pickLocale(['zh-Hans-CN'])).toBe('zh-Hans')
    // Traditional by script or by region: Taiwan, Hong Kong and Macao
    expect(pickLocale(['zh-Hant-TW'])).toBe('zh-Hant')
    expect(pickLocale(['zh-Hant'])).toBe('zh-Hant')
    expect(pickLocale(['zh-TW'])).toBe('zh-Hant')
    expect(pickLocale('zh-TW,zh;q=0.9,en;q=0.8')).toBe('zh-Hant')
    expect(pickLocale(['zh-HK'])).toBe('zh-Hant')
    expect(pickLocale(['zh-MO'])).toBe('zh-Hant')
    expect(pickLocale(['zh-CN', 'zh-TW'])).toBe('zh-Hans')
    expect(pickLocale(['ja-JP'])).toBe('en')
    expect(intlLocale('zh-Hans')).toBe('zh-CN')
    expect(intlLocale('zh-Hant')).toBe('zh-TW')
    // a Taiwan source's name stored under zh-TW shows in Traditional Chinese, not in Simplified
    expect(localName({ 'zh-TW': '雞胸肉' }, 'zh-Hant')).toBe('雞胸肉')
    expect(localName({ 'zh-Hant': '雞胸肉(生)', 'zh-TW': '雞胸肉' }, 'zh-Hant')).toBe('雞胸肉(生)')
    expect(localName({ 'zh-TW': '雞胸肉' }, 'zh-Hans')).toBeUndefined()
    expect(intlLocale('fr')).toBe('fr-CH')
    expect(intlLocale('xx')).toBe('en-GB')
  })
})
