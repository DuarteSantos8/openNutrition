// The languages openNutrition speaks, and how each one formats numbers and dates. No React or
// dictionaries in here, so server code and zod schemas can import it cheaply.
export const LOCALE_IDS = ['en', 'de', 'fr', 'it', 'es', 'pt', 'pt-BR', 'vi', 'zh-Hans', 'zh-Hant'] as const
export type Locale = (typeof LOCALE_IDS)[number]

export const LOCALE_NAMES: Record<Locale, string> = { en: 'English', de: 'Deutsch', fr: 'Français', it: 'Italiano', es: 'Español', pt: 'Português (Portugal)', 'pt-BR': 'Português (Brasil)', vi: 'Tiếng Việt', 'zh-Hans': '简体中文', 'zh-Hant': '繁體中文' }

// Swiss formats for the Swiss languages (1'234.5, 17.10.2026), the usual ones elsewhere
const INTL: Record<Locale, string> = { en: 'en-GB', de: 'de-CH', fr: 'fr-CH', it: 'it-CH', es: 'es-ES', pt: 'pt-PT', 'pt-BR': 'pt-BR', vi: 'vi-VN', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' }
const SPEECH: Record<Locale, string> = { en: 'en-US', de: 'de-CH', fr: 'fr-CH', it: 'it-CH', es: 'es-ES', pt: 'pt-PT', 'pt-BR': 'pt-BR', vi: 'vi-VN', 'zh-Hans': 'zh-CN', 'zh-Hant': 'zh-TW' }

const existing = (id: string): Locale | null => ((LOCALE_IDS as readonly string[]).includes(id) ? (id as Locale) : null)

export const isLocale = (v: unknown): v is Locale => typeof v === 'string' && (LOCALE_IDS as readonly string[]).includes(v)
export const intlLocale = (l: string) => INTL[isLocale(l) ? l : 'en']
export const speechLocale = (l: string) => SPEECH[isLocale(l) ? l : 'en']

/**
 * The app language for one BCP 47 tag, or null. Chinese is told by script: Hans is Simplified and
 * Hant is Traditional; the region tags tw, hk and mo are Traditional too. Without a zh-Hant pack, a
 * Traditional tag would fall back to zh-Hans rather than to an unrelated language.
 */
export function localeFor(tag: string): Locale | null {
  const t = tag.trim().toLowerCase()
  if (t === 'zh' || t.startsWith('zh-')) {
    const traditional = /^zh-(hant|tw|hk|mo)(-|$)/.test(t)
    return existing(traditional ? 'zh-Hant' : 'zh-Hans') ?? (traditional ? existing('zh-Hans') : null)
  }
  // Brazilian Portuguese by region; every other Portuguese tag (pt, pt-PT, pt-AO, pt-MZ…) is pt-PT
  if (t === 'pt-br' || t.startsWith('pt-br-')) return existing('pt-BR') ?? existing('pt')
  return existing(t.slice(0, 2))
}

/**
 * A record's name in the app language, if its source has one. Traditional Chinese also reads a name
 * stored under the region tag zh-TW (the Taiwan Food Nutrient Database writes its names that way),
 * and Brazilian Portuguese reads a name stored under pt.
 */
export function localName(names: Partial<Record<string, string>> | null | undefined, locale: string): string | undefined {
  // Food sources store one Portuguese name, under pt: Brazilian Portuguese reads that one too
  return names?.[locale] ?? (locale === 'zh-Hant' ? names?.['zh-TW'] : locale === 'pt-BR' ? names?.pt : undefined)
}

/**
 * Accept-Language's tags, most wanted first: by q-value, ties in the order given; q=0 means "not this
 * one" (RFC 9110). The result can be saved as an account's language, so the weights count.
 */
function acceptedTags(header: string): string[] {
  return header
    .split(',')
    .map((part, i) => {
      const [tag, ...params] = part.split(';').map((x) => x.trim())
      // held to the range RFC 9110 allows, 0 to 1; an unreadable q is kept but after every readable one
      const raw = params.find((p) => /^q=/i.test(p))?.slice(2)
      const q = raw === undefined ? 1 : /^\s*(\d+(?:\.\d*)?|\.\d+)\s*$/.test(raw) ? Number(raw) : NaN
      const weight = Number.isFinite(q) ? Math.min(1, Math.max(0, q)) : 1e-9
      return { tag, weight, i }
    })
    .filter((x) => x.tag && x.weight > 0)
    .sort((a, b) => b.weight - a.weight || a.i - b.i)
    .map((x) => x.tag)
}

/** The first of the browser's (or Accept-Language's) languages we speak, else English. */
export function pickLocale(langs: readonly string[] | string | null | undefined): Locale {
  const list = typeof langs === 'string' ? acceptedTags(langs) : (langs ?? [])
  for (const l of list) {
    const hit = localeFor(l)
    if (hit) return hit
  }
  return 'en'
}

/** Where the app keeps the language of the last session (AppProvider writes it). */
export const LAST_LOCALE_KEY = 'on-locale'

/** Forget the last-used language, when an account leaves this device (sign-out, deletion). */
export function forgetDeviceLocale() {
  try {
    localStorage.removeItem(LAST_LOCALE_KEY)
  } catch {
    // storage blocked: nothing kept
  }
}

/** The language the user last used in this app, else the browser's: for screens shown before the account loads. */
export function deviceLocale(): Locale {
  try {
    const last = typeof localStorage === 'undefined' ? null : localStorage.getItem(LAST_LOCALE_KEY)
    if (isLocale(last)) return last
  } catch {
    // storage blocked: the browser's language will do
  }
  return browserLocale()
}

export const browserLocale = (): Locale => (typeof navigator === 'undefined' ? 'en' : pickLocale(navigator.languages?.length ? navigator.languages : [navigator.language]))
