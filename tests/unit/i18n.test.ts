import { describe, expect, it } from 'vitest'
import en from '@/i18n/en'
import de from '@/i18n/de'
import fr from '@/i18n/fr'
import it_ from '@/i18n/it'
import es from '@/i18n/es'
import pt from '@/i18n/pt'
import ptBR from '@/i18n/pt-BR'
import vi from '@/i18n/vi'
import zh from '@/i18n/zh'
import zhHant from '@/i18n/zh-Hant'
import { translator } from '@/i18n'
import { deviceLocale, intlLocale, LAST_LOCALE_KEY, localName, pickLocale } from '@/i18n/locales'

const PACKS = { de, fr, it: it_, es, pt, 'pt-BR': ptBR, vi, 'zh-Hans': zh, 'zh-Hant': zhHant }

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
  it('writes Brazilian Portuguese without European Portuguese words or forms', () => {
    const text = Object.values(ptBR).join('\n')
    const european = /(?:^|[^\p{L}])(?:definições|ecrã|telemóvel|ficheiro\p{L}*|palavra-passe|registo|registar|pequeno-almoço|utilizador\p{L}*|partilhar|a carregar|tens|queres|podes|estás)(?=$|[^\p{L}])/iu
    expect(text).not.toMatch(european)
    expect(text).not.toMatch(/[«»]/u)
    expect(ptBR['common.save']).toBe('Salvar')
    expect(ptBR['tab.settings']).toBe('Configurações')
    expect(ptBR['common.delete']).toBe('Excluir')
  })
  it('starts pre-account screens in the language last used in the app, else the browser\'s', () => {
    const store = new Map<string, string>()
    const g = globalThis as { localStorage?: unknown; navigator?: unknown }
    const had = { localStorage: g.localStorage, navigator: g.navigator }
    Object.defineProperty(globalThis, 'localStorage', { value: { getItem: (k: string) => store.get(k) ?? null }, configurable: true })
    Object.defineProperty(globalThis, 'navigator', { value: { languages: ['de-CH'], language: 'de-CH' }, configurable: true })
    try {
      expect(deviceLocale()).toBe('de')
      store.set(LAST_LOCALE_KEY, 'pt-BR')
      expect(deviceLocale()).toBe('pt-BR')
      store.set(LAST_LOCALE_KEY, 'xx')
      expect(deviceLocale()).toBe('de')
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { value: had.localStorage, configurable: true })
      Object.defineProperty(globalThis, 'navigator', { value: had.navigator, configurable: true })
    }
  })
  it('uses no em dashes in UI copy', () => {
    for (const pack of [en, ...Object.values(PACKS)]) for (const [k, v] of Object.entries(pack)) expect(v.includes('—'), k).toBe(false)
  })
  it('reads a very long q-value in linear time', () => {
    // backtracking over these digits takes seconds, a linear match a few milliseconds
    const header = `en;q=${'1'.repeat(50_000)}x, de;q=0.5`
    const start = performance.now()
    expect(pickLocale(header)).toBe('de')
    expect(performance.now() - start).toBeLessThan(1000)
  })
  it('picks the first browser language we speak, with Swiss formats for the Swiss languages', () => {
    expect(pickLocale(['it-CH', 'de-CH'])).toBe('it')
    // Brazil by region; every other Portuguese is Portugal's
    expect(pickLocale('pt-BR,pt;q=0.9,en;q=0.8')).toBe('pt-BR')
    expect(pickLocale(['pt-br'])).toBe('pt-BR')
    expect(pickLocale(['pt-PT'])).toBe('pt')
    expect(pickLocale(['pt'])).toBe('pt')
    expect(pickLocale(['pt-AO'])).toBe('pt')
    // Accept-Language weights: highest first, q=0 never
    expect(pickLocale('fr;q=0, de;q=0.9')).toBe('de')
    expect(pickLocale('fr-CH;q=0.1, pt-BR;q=0.9')).toBe('pt-BR')
    expect(pickLocale('ja, it;q=0.5, es;q=0.5')).toBe('it')
    expect(pickLocale('de;q=0')).toBe('en')
    // an unreadable q comes after every readable one, and a q above 1 is 1
    expect(pickLocale('pt-BR;q=abc, en;q=0.8')).toBe('en')
    expect(pickLocale('en;q=0.9, pt-BR;q=0.1x')).toBe('en')
    expect(pickLocale('ja, pt-BR;q=abc')).toBe('pt-BR')
    // RFC 9110 allows a bare trailing dot
    expect(pickLocale('pt-BR;q=1., en;q=0.5')).toBe('pt-BR')
    expect(pickLocale('ja, de;q=0.')).toBe('en')
    expect(pickLocale('de;q=5, pt-BR')).toBe('de')
    expect(pickLocale('pt-BR, de;q=5')).toBe('pt-BR')
    expect(intlLocale('pt-BR')).toBe('pt-BR')
    // food sources store one Portuguese name, under pt
    expect(localName({ pt: 'Aveia' }, 'pt-BR')).toBe('Aveia')
    expect(localName({ pt: 'Aveia' }, 'es')).toBeUndefined()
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
