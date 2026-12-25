import type { T } from '@/i18n'
import { api, invalidate, type ApiError } from '@/lib/client/api'
import { errorText, toast } from './ui'
import { unitWord } from './units'

export interface Dose {
  supplementId: string
  servings: number
  date: string
  scheduledTime: string | null
  countsTowardTotals?: boolean
}

export const intakesChanged = () => invalidate('/api/v1/stack', '/api/v1/diary/', '/api/v1/intakes', '/api/v1/analytics/')

/** on their way right now: a second tap on the same button is not a second dose */
const busy = new Set<string>()

/** Log one dose, or all that are open at once. A tap by accident goes away again with one tap on Undo. */
export async function takeDoses(asked: Dose[], t: T): Promise<boolean> {
  const id = (d: Dose) => `${d.supplementId}|${d.date}|${d.scheduledTime ?? ''}`
  const list = asked.filter((d) => !busy.has(id(d)))
  if (!list.length) return false
  list.forEach((d) => busy.add(id(d)))
  const ids: string[] = []
  let taken = 0
  let failed: unknown = null
  for (const body of list) {
    try {
      const r = await api<{ intake?: { id?: string } }>('/api/v1/intakes', { body })
      taken++
      if (r?.intake?.id) ids.push(r.intake.id)
    } catch (e) {
      failed = e
      // one that was taken on another device meanwhile does not hold up the rest
      if ((e as ApiError).code !== 'already_taken') break
    }
  }
  list.forEach((d) => busy.delete(id(d)))
  intakesChanged()
  const undo = () =>
    void Promise.all(ids.map((id) => api(`/api/v1/intakes/${id}`, { method: 'DELETE' })))
      .catch((e) => toast(errorText(e, t), true))
      .finally(intakesChanged)
  // some of them wait in the queue of this device: then Undo could take back only a part, and is not offered
  if (taken) toast(list.length > 1 ? t('supp.takenAll', { n: taken }) : t('supp.taken'), false, ids.length === taken ? { label: t('common.undo'), run: undo } : undefined)
  if (failed && (!taken || (failed as ApiError).code !== 'already_taken')) toast((failed as ApiError).code === 'already_taken' ? t('supp.alreadyTaken') : errorText(failed, t), true)
  return !failed
}

const WEIGHED = /^(g|mg|µg|mcg|ug|ml|l|iu|ie)$/i

/** How much one dose is: "1 capsule", "2 × capsule", "10 g". */
export function doseText(servings: number, quantity: number, unit: string, t: T, num: (v: number, digits?: number) => string): string {
  const n = Math.round(servings * quantity * 100) / 100
  return n === 1 || WEIGHED.test(unit.trim()) ? `${num(n, 2)} ${unitWord(unit, t)}` : `${num(n, 2)} × ${unitWord(unit, t)}`
}
