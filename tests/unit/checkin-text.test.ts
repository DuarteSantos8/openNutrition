import { describe, expect, it } from 'vitest'
import { missingText } from '@/lib/client/checkin'
import type { T } from '@/i18n'

const t = ((k: string, v?: Record<string, unknown>) => `${k}${v ? ' ' + Object.values(v).join() : ''}`) as unknown as T

describe('what the check-in still waits for', () => {
  it('names only what is missing, one or many', () => {
    expect(missingText({ completeDays: 3, weighIns: 0 }, t)).toBe('checkin.missing checkin.needDays 3')
    expect(missingText({ completeDays: 1, weighIns: 2 }, t)).toBe('checkin.missing checkin.needDay + checkin.needWeighIns 2')
    expect(missingText({ completeDays: 0, weighIns: 1 }, t)).toBe('checkin.missing checkin.needWeighIn')
    expect(missingText({ completeDays: 0, weighIns: 0, waitDays: 4 }, t)).toBe('checkin.missingWait 4')
  })
  it('never ends in nothing', () => {
    expect(missingText(null, t)).toBe('checkin.missing checkin.needDay')
  })
})
