import { afterEach, describe, expect, it, vi } from 'vitest'
import en from '@/i18n/en'
import type { T } from '@/i18n'

const { api, toast } = vi.hoisted(() => ({ api: vi.fn(), toast: vi.fn() }))
vi.mock('@/lib/client/api', () => ({ api, invalidate: vi.fn() }))
vi.mock('@/components/ui', () => ({ toast, errorText: () => 'error' }))
import { doseText, takeDoses } from '@/components/doses'
import { makeFormat } from '@/lib/client/format'

const t = ((k: string) => (k === 'meta.locale' ? 'en' : (en as Record<string, string>)[k])) as unknown as T
const num = makeFormat({ locale: 'en', unitSystem: 'metric' } as never).num
const dose = (id: string, scheduledTime: string | null = null) => ({ supplementId: id, servings: 1, date: '2026-12-25', scheduledTime })
afterEach(() => vi.clearAllMocks())

describe('how much a dose is', () => {
  it('is not rounded to something else', () => {
    expect(doseText(1, 12.5, 'g', t, num)).toBe('12.5 g')
    expect(doseText(1, 1.25, 'g', t, num)).toBe('1.25 g')
    expect(doseText(1, 1, 'capsule', t, num)).toBe('1 capsule')
    expect(doseText(2, 1, 'capsule', t, num)).toBe('2 × capsule')
  })
})

describe('taking doses', () => {
  it('a double tap is one dose', async () => {
    api.mockImplementation(() => new Promise((r) => setTimeout(() => r({ intake: { id: 'a' } }), 20)))
    await Promise.all([takeDoses([dose('x')], t), takeDoses([dose('x')], t)])
    expect(api).toHaveBeenCalledTimes(1)
    // afterwards a second one on purpose is one more
    await takeDoses([dose('x')], t)
    expect(api).toHaveBeenCalledTimes(2)
  })
  it('offers Undo only when it can take back all of them', async () => {
    api.mockResolvedValueOnce({ intake: { id: 'a' } }).mockResolvedValueOnce({ queued: true })
    await takeDoses([dose('x', '08:00'), dose('y', '08:00')], t)
    expect(toast.mock.calls[0][2]).toBeUndefined()
    api.mockResolvedValueOnce({ intake: { id: 'a' } }).mockResolvedValueOnce({ intake: { id: 'b' } })
    await takeDoses([dose('x', '08:00'), dose('y', '08:00')], t)
    expect(toast.mock.calls[1][2]).toBeTruthy()
  })
})
