import { beforeEach, describe, expect, it, vi } from 'vitest'

const seen = vi.hoisted(() => ({ user: {} as Record<string, unknown>, sent: [] as unknown[], answer: [] as ((ok: boolean) => void)[], toasts: 0 }))
vi.mock('@/components/AppProvider', () => ({ useApp: () => ({ user: seen.user, setUser: (u: Record<string, unknown>) => (seen.user = u), t: (k: string) => k }) }))
vi.mock('@/components/ui', () => ({ errorText: () => 'no', toast: () => seen.toasts++ }))
vi.mock('@/lib/client/api', () => ({
  ApiError: class extends Error { status = 400 },
  api: (_: string, { body }: { body: { settings: object } }) => {
    seen.sent.push(body)
    const stored = seen.sent.length
    return new Promise((ok, no) => seen.answer.push((good) => (good ? ok({ user: { id: 'u', stored, settings: { theme: 'x', ...body.settings } } }) : no(new ApiError(0, 'x', 'x')))))
  },
}))
import { ApiError } from '@/lib/client/api'
import { mergeChange, usePatchMe } from '@/app/(app)/settings/usePatchMe'

const s = () => seen.user.settings as Record<string, unknown>
const tick = () => new Promise((r) => setTimeout(r))
beforeEach(() => Object.assign(seen, { user: { id: 'u', settings: { a: 1, b: 1 } }, sent: [], answer: [], toasts: 0 }))

describe('saving settings', () => {
  it('shows a change at once and sends quick taps one after the other, the last ones in one piece', async () => {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const tap = () => usePatchMe()({ settings: { a: (s().a as number) + 1 } })
    const all = [tap(), tap(), tap(), tap()]
    expect(s().a).toBe(5)
    expect(seen.sent).toEqual([{ settings: { a: 2 } }])
    seen.answer[0](true)
    await tick()
    // the answer to the first is older than what is on screen
    expect(s().a).toBe(5)
    expect(seen.sent[1]).toEqual({ settings: { a: 5 } })
    seen.answer[1](true)
    expect(await Promise.all(all)).toEqual([true, true, true, true])
    expect(seen.user).toMatchObject({ stored: 2, settings: { a: 5 } })
  })

  it('goes back to what is stored when it fails, and says so', async () => {
    const r = usePatchMe()({ settings: { a: 9 } })
    expect(s().a).toBe(9)
    seen.answer[0](false)
    expect(await r).toBe(false)
    expect(s()).toEqual({ a: 1, b: 1 })
    expect(seen.toasts).toBe(1)
  })

  it('a change made right after an answer goes out too', async () => {
    const patch = usePatchMe()  
    void patch({ settings: { a: 2 } }).then(() => patch({ settings: { b: 3 } }))
    seen.answer[0](true)
    await tick()
    expect(seen.sent).toHaveLength(2)
    seen.answer[1](true)
    await tick()
  })

  it('one refused value does not take the others down with it', async () => {
    // eslint-disable-next-line react-hooks/rules-of-hooks
    const save = (settings: object) => usePatchMe()({ settings: settings as Record<string, unknown> })
    const all = [save({ a: 2 }), save({ a: 1600 }), save({ b: 7 })]
    seen.answer[0](true)
    await tick()
    seen.answer[1](false) // both in one piece
    await tick()
    seen.answer[2](false) // the first alone
    await tick()
    expect(seen.sent[3]).toEqual({ settings: { b: 7 } })
    seen.answer[3](true)
    expect(await Promise.all(all)).toEqual([true, false, true])
    expect(s().b).toBe(7)
    expect(seen.toasts).toBe(1)
  })

  it('puts changes together like the server: each setting whole, fasting field by field', () => {
    expect(mergeChange({ theme: 'dark', settings: { a: { x: 1 }, fasting: { enabled: true } } }, { settings: { a: { y: 2 }, fasting: { goalHours: 14 } } })).toEqual({ theme: 'dark', settings: { a: { y: 2 }, fasting: { enabled: true, goalHours: 14 } } })
  })
})
