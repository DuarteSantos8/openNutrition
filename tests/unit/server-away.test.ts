// "Server not reachable": shown when nothing answers, gone by itself, and never a reason to keep the phone busy.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const page = { hidden: false }
const net = { onLine: true }
let m: typeof import('@/lib/client/serverAway')
let asked: string[][]
/** what the next round finds */
let answer: (path: string) => boolean

beforeEach(async () => {
  vi.useFakeTimers()
  vi.stubGlobal('document', page)
  vi.stubGlobal('navigator', net)
  Object.assign(page, { hidden: false })
  Object.assign(net, { onLine: true })
  vi.resetModules()
  m = await import('@/lib/client/serverAway')
  asked = []
  answer = () => false
  m.onRetry((paths) => {
    asked.push(paths)
    for (const p of [...paths, '/me']) m.readWent(p, answer(p))
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('asks less and less often, and stops when the server is back', () => {
  m.readWent('/day', false)
  vi.advanceTimersByTime(600)
  expect(m.isAway()).toBe(true)
  vi.advanceTimersByTime(10 * 60_000)
  expect(asked.length).toBeGreaterThan(4)
  expect(asked.length).toBeLessThan(10)
  answer = () => true
  vi.advanceTimersByTime(120_000)
  expect(m.isAway()).toBe(false)
  const n = asked.length
  vi.advanceTimersByTime(10 * 60_000)
  expect(asked.length).toBe(n)
})

it('one read that is not on screen any more does not leave the line there for ever', () => {
  m.readWent('/barcode', false)
  vi.advanceTimersByTime(600)
  expect(m.isAway()).toBe(true)
  answer = (p) => p === '/me'
  m.onRetry(() => m.readWent('/me', true))
  vi.advanceTimersByTime(10_000)
  expect(m.isAway()).toBe(false)
})

it('one card that fails next to others that answer shows nothing', () => {
  const seen: boolean[] = []
  m.subscribeAway(() => seen.push(m.isAway()))
  answer = (p) => p !== '/slow'
  m.readWent('/slow', false)
  m.readWent('/day', true)
  vi.advanceTimersByTime(60_000)
  expect(asked.length).toBeGreaterThan(0)
  expect(seen).toEqual([])
})

it('without a network, or with the app in the background, nothing is asked', () => {
  for (const off of [() => (net.onLine = false), () => (page.hidden = true)]) {
    Object.assign(net, { onLine: true })
    page.hidden = false
    asked = []
    off()
    m.readWent('/day', false)
    vi.advanceTimersByTime(10 * 60_000)
    expect(asked).toEqual([])
    Object.assign(net, { onLine: true })
    page.hidden = false
    answer = () => true
    m.lookAgain()
    expect(asked.length).toBe(1)
    expect(m.isAway()).toBe(false)
    answer = () => false
  }
})
