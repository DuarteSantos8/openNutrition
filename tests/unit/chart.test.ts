import { describe, expect, it } from 'vitest'
import { axisSteps, splitOpenTail } from '@/lib/client/chart'

const p = (y: number, open?: boolean) => ({ y, open })

describe('splitOpenTail', () => {
  it('keeps a fully settled series as is', () => {
    const pts = [p(1), p(2)]
    expect(splitOpenTail(pts)).toEqual({ closed: pts, tail: [] })
  })
  it('joins the open tail to the last settled point', () => {
    const r = splitOpenTail([p(2000), p(2100), p(400, true)])
    expect(r.closed.map((x) => x.y)).toEqual([2000, 2100])
    expect(r.tail.map((x) => x.y)).toEqual([2100, 400])
  })
  it('handles a series that is only today', () => {
    const r = splitOpenTail([p(400, true)])
    expect(r.closed).toEqual([])
    expect(r.tail.map((x) => x.y)).toEqual([400])
  })
  it('only looks at the end of the series', () => {
    const r = splitOpenTail([p(1, true), p(2)])
    expect(r.tail).toEqual([])
  })
})

describe('axisSteps', () => {
  it('gives a small range of weights more than one line', () => {
    expect(axisSteps(67.51, 68.39)).toEqual([67.6, 67.8, 68, 68.2])
  })
  it('keeps round numbers for calories and through zero', () => {
    expect(axisSteps(-120, 2500)).toEqual([0, 1000, 2000])
    expect(axisSteps(-1, 1)).toEqual([-1, 0, 1])
  })
  it('always two to seven lines, inside the range', () => {
    for (let i = 0; i < 5000; i++) {
      const min = ((i * 7919) % 1000) / 7
      const range = 10 ** (((i * 104729) % 700) / 100 - 2)
      const lines = axisSteps(min, min + range)
      expect(lines.length, `${min} + ${range}`).toBeGreaterThanOrEqual(2)
      expect(lines.length, `${min} + ${range}`).toBeLessThanOrEqual(7)
      expect(lines[0]).toBeGreaterThanOrEqual(min - 1e-6)
      expect(lines.at(-1)!).toBeLessThanOrEqual(min + range + 1e-6 * (1 + min + range))
    }
  })
  it('has no steps finer than its labels', () => {
    const one = (v: number) => v.toFixed(1)
    // weights of 80.1 and 80.2: no line at 80.15 that says 80.2
    expect(axisSteps(80.088, 80.212, one)).toEqual([80.1, 80.2])
    expect(axisSteps(67.51, 68.39, one)).toEqual([67.6, 67.8, 68, 68.2])
    expect(axisSteps(1999.8, 2000.3, (v) => v.toFixed(0))).toEqual([2000])
  })
  it('has nothing to say about no range at all', () => expect(axisSteps(5, 5)).toEqual([]))
})
