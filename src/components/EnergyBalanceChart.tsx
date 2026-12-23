'use client'
// Energy in and out, one column per day (or per week over a long period): the energy burned as a
// stacked bar, resting at the bottom and active on top, what was eaten as a line with dots over it,
// and under it a thin strip of the balance (eaten minus burned) around zero, a deficit going down.
// Tapping a column shows the day in numbers. Same grid, type and tooltip as LineChart.
import { useLayoutEffect, useRef, useState } from 'react'
import type { BalanceCol } from '@/lib/energyBalance'

const W = 340

export type { BalanceCol }

export function EnergyBalanceChart({
  cols,
  h = 170,
  formatValue,
  formatDate,
  monthName,
  label,
  names,
}: {
  cols: BalanceCol[]
  h?: number
  formatValue: (v: number) => string
  formatDate: (iso: string) => string
  monthName: (m: number) => string
  label: string
  names: { basal: string; active: string; eaten: string; burned: string; delta: string; soFar: string }
}) {
  const wrapRef = useRef<HTMLDivElement>(null)
  const svgRef = useRef<SVGSVGElement>(null)
  const tipRef = useRef<HTMLDivElement>(null)
  const [sel, setSel] = useState<number | null>(null)
  const [seen, setSeen] = useState(cols)
  if (seen !== cols) {
    setSeen(cols)
    setSel(null)
  }

  const STRIP = 44 // height of the balance strip under the bars
  const GAP = 10
  const P = { l: 36, r: 10, t: 10, b: 20 }
  const H = h + GAP + STRIP
  const top = h - P.b // bottom of the bars
  const n = cols.length
  const slot = (W - P.l - P.r) / Math.max(1, n)
  const bw = Math.max(1, Math.min(18, slot * 0.68))
  const cx = (i: number) => P.l + slot * (i + 0.5)

  const maxV = Math.max(1, ...cols.map((c) => Math.max((c.basal ?? 0) + (c.active ?? 0), c.eaten ?? 0)))
  const raw = maxV / 3
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  let step = 10 * pow
  for (const m of [1, 2, 2.5, 5, 10])
    if (raw <= m * pow) {
      step = m * pow
      break
    }
  const ymax = Math.ceil((maxV * 1.06) / step) * step
  const Y = (v: number) => P.t + (1 - v / ymax) * (top - P.t)

  const dmax = Math.max(100, ...cols.map((c) => Math.abs(c.delta ?? 0)))
  const s0 = h + GAP + STRIP / 2 // zero line of the strip
  const D = (v: number) => s0 - (v / dmax) * (STRIP / 2 - 3)

  useLayoutEffect(() => {
    const tip = tipRef.current
    const wrap = wrapRef.current
    if (sel === null || !tip || !wrap) return
    const cw = wrap.clientWidth
    const tw = tip.offsetWidth
    const x = (cx(sel) / W) * cw
    tip.style.left = Math.max(4, Math.min(cw - tw - 4, x - tw / 2)) + 'px'
    tip.style.top = '4px'
  })

  const grid: React.ReactNode[] = []
  for (let v = 0; v <= ymax + 1e-9; v += step) {
    grid.push(
      <g key={'y' + v}>
        <line x1={P.l} y1={Y(v)} x2={W - P.r} y2={Y(v)} stroke="var(--sep-op)" strokeWidth="1" strokeDasharray={v === 0 ? undefined : '2 4'} />
        <text x={P.l - 5} y={Y(v) + 3.5} textAnchor="end" fontSize="9.5" fill="var(--label-2)">{formatValue(v)}</text>
      </g>,
    )
  }
  // date ticks: the first of each month, or three dates on a short period
  const ticks: { i: number; txt: string; anchor: 'start' | 'middle' | 'end' }[] = []
  cols.forEach((c, i) => {
    if (i > 0 && c.d.slice(8) <= '07' && cols[i - 1].d.slice(5, 7) !== c.d.slice(5, 7)) ticks.push({ i, txt: monthName(Number(c.d.slice(5, 7)) - 1), anchor: 'middle' })
  })
  if (ticks.length < 2 && n > 1) {
    ticks.length = 0
    for (const [i, anchor] of [[0, 'start'], [Math.floor((n - 1) / 2), 'middle'], [n - 1, 'end']] as const) {
      const dd = cols[i].d
      ticks.push({ i, txt: `${Number(dd.slice(8))} ${monthName(Number(dd.slice(5, 7)) - 1)}`, anchor })
    }
  }
  const every = Math.max(1, Math.ceil(ticks.length / 7))

  const eatenPts = cols.map((c, i) => (c.eaten !== undefined ? { x: cx(i), y: Y(c.eaten), open: c.open } : null))
  const segs: string[] = []
  let cur: string[] = []
  eatenPts.forEach((p) => {
    if (p && !p.open) cur.push(`${p.x.toFixed(1)},${p.y.toFixed(1)}`)
    else if (cur.length) {
      segs.push(cur.join(' '))
      cur = []
    }
  })
  if (cur.length) segs.push(cur.join(' '))

  const onMove = (e: React.MouseEvent | React.TouchEvent) => {
    const c = 'touches' in e ? e.touches[0] : e
    if (!c || c.clientX === undefined || !svgRef.current || !n) return
    const r = svgRef.current.getBoundingClientRect()
    const vx = ((c.clientX - r.left) / (r.width || W)) * W
    setSel(Math.max(0, Math.min(n - 1, Math.floor((vx - P.l) / slot))))
  }

  const s = sel !== null ? cols[sel] : null
  const burned = s && s.basal !== undefined ? s.basal + (s.active ?? 0) : s?.active
  return (
    <div className="chart">
      <div className="chart-i" ref={wrapRef} onMouseMove={onMove} onMouseDown={onMove} onMouseLeave={() => setSel(null)} onTouchStart={onMove} onTouchMove={onMove}>
        <svg ref={svgRef} viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" style={{ aspectRatio: `${W}/${H}` }} role="img" aria-label={label}>
          {grid}
          {ticks.map((tk, k) =>
            k % every ? null : (
              <text key={'x' + k} x={cx(tk.i)} y={top + 14} textAnchor={tk.anchor} fontSize="9.5" fill="var(--label-2)">{tk.txt}</text>
            ),
          )}
          {sel !== null && <rect x={cx(sel) - slot / 2} y={P.t} width={slot} height={H - P.t} fill="var(--surface-3)" opacity=".6" rx="3" />}
          {cols.map((c, i) => {
            const b = c.basal ?? 0
            const a = c.active ?? 0
            const op = c.open ? 0.4 : 1
            return (
              <g key={c.d} opacity={op}>
                {b > 0 && <rect x={cx(i) - bw / 2} y={Y(b)} width={bw} height={Y(0) - Y(b)} fill="var(--burn-basal)" rx={bw > 4 ? 2 : 0} />}
                {a > 0 && <rect x={cx(i) - bw / 2} y={Y(b + a)} width={bw} height={Math.max(0.5, Y(b) - Y(b + a) - (b > 0 ? 1 : 0))} fill="var(--orange)" rx={bw > 4 ? 2 : 0} />}
              </g>
            )
          })}
          {segs.map((pts, k) => (
            <polyline key={'e' + k} points={pts} fill="none" stroke="var(--burn-eaten)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
          ))}
          {n <= 45 && eatenPts.map((p, i) => (p ? <circle key={'d' + i} cx={p.x} cy={p.y} r="2.6" fill={p.open ? 'var(--surface)' : 'var(--burn-eaten)'} stroke="var(--burn-eaten)" strokeWidth="1.4" /> : null))}
          {/* the balance strip: under the line a deficit, over it a surplus */}
          <line x1={P.l} y1={s0} x2={W - P.r} y2={s0} stroke="var(--sep-op)" strokeWidth="1" />
          <text x={P.l - 5} y={s0 + 3.5} textAnchor="end" fontSize="9.5" fill="var(--label-2)">±0</text>
          {cols.map((c, i) =>
            c.delta === undefined ? null : (
              <rect
                key={'b' + c.d}
                x={cx(i) - bw / 2}
                y={Math.min(s0, D(c.delta))}
                width={bw}
                height={Math.max(1, Math.abs(D(c.delta) - s0))}
                fill={c.delta < 0 ? 'var(--green)' : 'var(--red)'}
                opacity={0.85}
                rx={bw > 4 ? 1.5 : 0}
              />
            ),
          )}
        </svg>
        {s && (
          <div className="ctip burn-tip" ref={tipRef}>
            <div className="small dim">{formatDate(s.d)}{s.open ? ` · ${names.soFar}` : ''}</div>
            {burned !== undefined && <div className="small"><b>{names.burned}: {formatValue(burned)}</b></div>}
            {s.basal !== undefined && <div className="small"><span className="burn-dot" style={{ background: 'var(--burn-basal)' }} />{names.basal}: {formatValue(s.basal)}</div>}
            {s.active !== undefined && <div className="small"><span className="burn-dot" style={{ background: 'var(--orange)' }} />{names.active}: {formatValue(s.active)}</div>}
            {s.eaten !== undefined && <div className="small"><span className="burn-dot" style={{ background: 'var(--burn-eaten)' }} />{names.eaten}: {formatValue(s.eaten)}</div>}
            {s.delta !== undefined && <div className="small" style={{ color: s.delta < 0 ? 'var(--green-t)' : 'var(--red-t)' }}>{names.delta}: {s.delta > 0 ? '+' : ''}{formatValue(s.delta)}</div>}
          </div>
        )}
      </div>
    </div>
  )
}
