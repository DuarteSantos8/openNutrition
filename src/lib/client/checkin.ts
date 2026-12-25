import type { T } from '@/i18n'

/** What the weekly check-in still waits for, in one sentence. `waitDays` is absent on an older server. */
/** Enough is logged, only some days are still to pass. */
export const onlyWaiting = (m: { completeDays: number; weighIns: number; waitDays?: number } | null) => !!m && !m.completeDays && !m.weighIns && !!m.waitDays

export function missingText(m: { completeDays: number; weighIns: number; waitDays?: number } | null, t: T): string {
  if (m && !m.completeDays && !m.weighIns && m.waitDays) return t('checkin.missingWait', { n: m.waitDays })
  // only what is really missing: "0 more weigh-ins" is no help
  const { completeDays = 0, weighIns = 0 } = m ?? {}
  const what = [
    completeDays > 1 ? t('checkin.needDays', { n: completeDays }) : completeDays === 1 || !weighIns ? t('checkin.needDay') : '',
    weighIns > 1 ? t('checkin.needWeighIns', { n: weighIns }) : weighIns === 1 ? t('checkin.needWeighIn') : '',
  ]
  return t('checkin.missing', { what: what.filter(Boolean).join(' + ') })
}
