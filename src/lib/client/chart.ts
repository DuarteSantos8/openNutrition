// Pure helpers for LineChart, kept apart so they can be unit tested without a DOM.

export interface OpenPoint {
  open?: boolean
}

/**
 * Splits a series into the settled part and its open tail. Trailing points flagged `open` (today,
 * still being logged) are drawn dashed from the last settled point, so a half-eaten day reads as
 * "so far" instead of a cliff. The tail starts with that last settled point to keep the line joined.
 */
export function splitOpenTail<P extends OpenPoint>(points: P[]): { closed: P[]; tail: P[] } {
  let i = points.length
  while (i > 0 && points[i - 1].open) i--
  if (i === points.length) return { closed: points, tail: [] }
  if (i === 0) return { closed: [], tail: points }
  return { closed: points.slice(0, i), tail: points.slice(i - 1) }
}

/**
 * Where a chart draws its lines: round numbers between `min` and `max`, about four of them and never
 * fewer than two, so a height can be read off. Steps of 1, 2 or 5 only: at 67.25 the label would say 67.3.
 * Steps finer than the labels (`label`) are left out as well; one line is better than one with a wrong number.
 */
export function axisSteps(min: number, max: number, label?: (v: number) => string): number[] {
  const range = max - min
  if (!(range > 0) || !isFinite(range)) return []
  let best: number[] = []
  let few: number[] = []
  const pow = Math.floor(Math.log10(range))
  for (let k = pow + 1; k >= pow - 1; k--)
    for (const m of [5, 2, 1]) {
      // counted in whole steps, so 0.1 + 0.2 stays 0.3
      const at = (n: number) => Number((n * m * 10 ** k).toPrecision(12))
      const from = Math.ceil(min / at(1) - 1e-9)
      const count = Math.floor(max / at(1) + 1e-9) - from + 1
      if (count < 1 || (best.length && Math.abs(count - 4) >= Math.abs(best.length - 4))) continue
      if (label && Array.from({ length: count + 1 }, (_, i) => from - 1 + i).some((n) => label(at(n)) === label(at(n + 1)))) continue
      const lines = Array.from({ length: count }, (_, i) => at(from + i) || 0)
      if (count > 1) best = lines
      else few = lines
    }
  return best.length ? best : few
}
