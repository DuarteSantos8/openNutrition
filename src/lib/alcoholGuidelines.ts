// Public low-risk drinking guidelines the Alcohol card in Stats compares a person's intake with. The
// figures and where they come from are listed on the "How your numbers are calculated" page (/how);
// they are references, not medical advice. All amounts are grams of pure alcohol.
//
//  - UK Chief Medical Officers (2016): no more than 14 units a week, men and women, 1 unit = 8 g.
//  - Canada, CCSA (2023): up to 2 standard drinks a week is low risk, 3 to 6 moderate, 7 or more
//    increasingly high; a standard drink is 13.45 g.
//  - Italy, CREA / ISS (2018): up to 2 units a day for men, 1 for women and over 65s; a unit is 12 g.
//  - WHO (2023): no level of alcohol is safe for health; 60 g or more on one occasion is heavy episodic
//    drinking. Shown whatever guideline is picked.
// The US Dietary Guidelines 2025 to 2030 give no number any more, so there is none to compare with.

export const GUIDELINES = ['uk', 'ca', 'it'] as const
export type GuidelineId = (typeof GUIDELINES)[number]

/** grams of alcohol in one standard drink / unit of each guideline */
export const DRINK_G = { uk: 8, ca: 13.45, it: 12 } as const

/** 60 g or more on one day: WHO's heavy episodic drinking */
export const EPISODE_G = 60

export type Sex = 'male' | 'female'

/** The limits that differ by sex follow the profile ("other" counts as the one picked for the formulas); unknown takes the lower one. */
export function guidelineSex(p?: { sex: 'male' | 'female' | 'other'; calcAs?: 'male' | 'female' } | null): Sex {
  const s = p ? (p.sex === 'other' ? p.calcAs : p.sex) : undefined
  return s === 'male' ? 'male' : 'female'
}

/** UK for everyone but Italians; a stored choice wins */
export function defaultGuideline(locale: string, stored?: string | null): GuidelineId {
  if (stored && (GUIDELINES as readonly string[]).includes(stored)) return stored as GuidelineId
  return locale.startsWith('it') ? 'it' : 'uk'
}

export type CanadaZone = 'low' | 'moderate' | 'high'

/** Canada's risk zone for an average week: up to 2 drinks, 3 to 6, 7 or more */
export function canadaZone(weekG: number): CanadaZone {
  const drinks = weekG / DRINK_G.ca
  return drinks <= 2 ? 'low' : drinks <= 6 ? 'moderate' : 'high'
}

export type AlcoholNotice =
  | { kind: 'week'; ok: boolean; limit: number }
  | { kind: 'zone'; zone: CanadaZone }
  | { kind: 'day'; ok: boolean; limit: number; n: number }
  | { kind: 'episode'; n: number }

/**
 * What the picked guideline says about this period. `weekG`: the average week (null with nothing
 * logged); `dayG`: the grams of each logged day. The WHO line about heavy days comes with every guideline.
 */
export function alcoholNotices(id: GuidelineId, sex: Sex, weekG: number | null, dayG: number[]): AlcoholNotice[] {
  const out: AlcoholNotice[] = []
  if (id === 'uk' && weekG !== null) {
    const limit = 14 * DRINK_G.uk
    out.push({ kind: 'week', ok: weekG <= limit, limit })
  }
  if (id === 'ca' && weekG !== null) out.push({ kind: 'zone', zone: canadaZone(weekG) })
  if (id === 'it' && dayG.length) {
    const limit = (sex === 'male' ? 2 : 1) * DRINK_G.it
    const n = dayG.filter((g) => g > limit).length
    out.push({ kind: 'day', ok: n === 0, limit, n })
  }
  const heavy = dayG.filter((g) => g >= EPISODE_G).length
  if (heavy) out.push({ kind: 'episode', n: heavy })
  return out
}

/** The daily line on the chart, when the guideline has one */
export function dailyLimit(id: GuidelineId, sex: Sex): number | null {
  return id === 'it' ? (sex === 'male' ? 2 : 1) * DRINK_G.it : null
}
