'use client'

import { useMemo, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { Header, Segmented, Skeleton } from '@/components/ui'
import { LineChart } from '@/components/LineChart'
import { useApi } from '@/lib/client/api'
import { localISO, addDays } from '@/lib/client/format'
import { consecutiveDays, trendWeights } from '@/lib/expenditure'
import type { NutrientMap } from '@/lib/nutrients/registry'
import './dashboard-v2.css'

type Day = { date: string; logged: boolean; food: NutrientMap; incomplete: boolean; targets: Record<string, number> | null }
type History = { days: Day[]; consistency: { days: number; loggedDays: number; share: number; currentStreak: number; averageMealsPerLoggedDay: number } }
type WeightRow = { date: string; weightKg: number }
type MeasureRow = { date: string; kind: string; value: number }
const ms = (date: string) => Date.parse(date + 'T12:00:00Z')
const monday = (date: string) => addDays(date, -((new Date(ms(date)).getUTCDay() + 6) % 7))
const average = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null

export default function DashboardV2() {
  const { t, fmt, user } = useApp()
  const today = localISO()
  const [range, setRange] = useState<'7' | '30' | '90' | '365'>('90')
  const from = addDays(today, -370)
  const history = useApi<History>(`/api/v1/analytics/history?from=${from}&to=${today}`)
  const weights = useApi<{ items: WeightRow[] }>(`/api/v1/body-weights?from=${from}&to=${today}`)
  const measurements = useApi<{ items: MeasureRow[] }>(`/api/v1/measurements?from=${from}&to=${today}`)

  const smoothWeights = useMemo<{ date: string; kg: number }[]>(() => {
    const rows = weights.data?.items ?? []
    if (!rows.length) return [] as { date: string; kg: number }[]
    const by = new Map(rows.map(r => [r.date, { weightKg: r.weightKg }]))
    const days = consecutiveDays(rows[0].date, rows.at(-1)!.date, by)
    const trend = trendWeights(days)
    return days.map((d, i) => ({ date: d.date, kg: trend[i] })).filter((p): p is { date: string; kg: number } => p.kg !== null)
  }, [weights.data])

  const weeks = useMemo(() => {
    const days = history.data?.days ?? []
    const smoothed = new Map<string, number>(smoothWeights.map(p => [p.date, p.kg]))
    const start = monday(addDays(today, -55))
    const out: { start: string; end: string; calories: number | null; target: number | null; weight: number | null; waist: number | null; loggedDays: number }[] = []
    for (let cursor = start; cursor <= today; cursor = addDays(cursor, 7)) {
      const end = [addDays(cursor, 6), today].sort()[0]
      const weekDays = days.filter(d => d.date >= cursor && d.date <= end)
      const energyDays = weekDays.filter(d => d.logged && typeof d.food.energy === 'number' && !d.incomplete)
      const targetDays = weekDays.filter(d => typeof d.targets?.energy === 'number')
      const weekStartTrend = smoothed.get(cursor) ?? null
      const waistWeek = (measurements.data?.items ?? []).filter(r => r.kind === 'waist' && r.date >= cursor && r.date <= end).map(r => r.value)
      out.push({ start: cursor, end, calories: average(energyDays.map(d => d.food.energy!)), target: average(targetDays.map(d => d.targets!.energy)), weight: weekStartTrend, waist: average(waistWeek), loggedDays: energyDays.length })
    }
    return out.slice(-6).reverse()
  }, [history.data, smoothWeights, measurements.data, today])

  const latest = weeks[0]
  const targetRateKg = user.settings.checkIn?.kgPerWeek ?? (user.settings.checkIn?.pctPerWeek != null && latest?.weight != null ? latest.weight * user.settings.checkIn.pctPerWeek / 100 : null)
  const statusColor = (error: number | null, green: number, amber: number) => error === null ? 'var(--label-2)' : error <= green ? 'var(--green-t)' : error <= amber ? 'var(--yellow-t)' : 'var(--red-t)'
  const fmtChange = (n: number | null, unit: string, digits = 0) => n === null ? '—' : `${n > 0 ? '+' : n < 0 ? '−' : ''}${fmt.num(Math.abs(n), digits)} ${unit}`
  const periodName = (date: string) => { const d = new Date(ms(date)); d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7)); const y = new Date(Date.UTC(d.getUTCFullYear(), 0, 1)); return `Week ${Math.ceil((((d.getTime() - y.getTime()) / 86400000) + 1) / 7)}` }
  const dateRange = (w: { start: string; end: string }) => `${fmt.date(w.start, { day: 'numeric', month: 'short' })} – ${fmt.date(w.end, { day: 'numeric', month: 'short' })}`

  const waistRows = (measurements.data?.items ?? []).filter(r => r.kind === 'waist').sort((a,b) => a.date.localeCompare(b.date))
  const unitWaist = user.unitSystem === 'imperial' ? 'in' : 'cm'
  const chartFrom = addDays(today, -(Number(range) - 1))
  const chartWeights = smoothWeights.filter(p => p.date >= chartFrom && p.date <= today)
  const chartWaist = waistRows.filter(r => r.date >= chartFrom && r.date <= today)
  const rawWeightRows = (weights.data?.items ?? []).filter(p => p.date >= chartFrom && p.date <= today)
  const chartPoints = rawWeightRows.map(p => { const trend = smoothWeights.find(x => x.date === p.date)?.kg; const waist = waistRows.find(x => x.date === p.date)?.value; return { t: ms(p.date), y: fmt.weightValue(p.weightKg), d: p.date, note: [trend == null ? '' : `Trend ${fmt.num(fmt.weightValue(trend), 1)} ${fmt.weightUnit}`, waist == null ? '' : `Waist ${fmt.num(user.unitSystem === 'imperial' ? waist / 2.54 : waist, 1)} ${unitWaist}`].filter(Boolean).join(' · ') || undefined } })
  const trendSeries = chartWeights.map(p => ({ t: ms(p.date), y: fmt.weightValue(p.kg), d: p.date }))
  const waistPoints = chartWaist.map(r => ({ t: ms(r.date), y: user.unitSystem === 'imperial' ? r.value / 2.54 : r.value, d: r.date }))
  const ready = !!history.data && !!weights.data && !!measurements.data

  return <div className="log-dashboard space-y-4">
    <Header title="Dashboard 2.0" back={{ label: t('tab.today'), to: '/' }} />
    {!ready ? <Skeleton /> : <>
      <section className="card log-chart-card">
        <div className="row-between gap-2 mb-3"><div><h2 className="font-semibold">Bodyweight & waist</h2><p className="muted text-xs mt-1">Smoothed weight trend and waist measurements</p></div></div>
        <div className="seg-range"><Segmented value={range} onChange={v => setRange(v as typeof range)} label="Chart period" options={[{ value: '7', label: '1W' }, { value: '30', label: '1M' }, { value: '90', label: '3M' }, { value: '365', label: '1Y' }]} /></div>
        <div className="mt-3">
          <LineChart points={chartPoints} series={chartPoints.length ? [{ points: chartPoints, color: 'color-mix(in srgb, var(--acc) 45%, transparent)', style: 'dots' }, { points: trendSeries, color: 'var(--acc)', style: 'line' }] : null} goal={user.settings.targetWeightKg ? fmt.weightValue(user.settings.targetWeightKg) : null} rightAxis={waistPoints.length ? { points: waistPoints, color: 'var(--teal)', unit: unitWaist, formatValue: v => fmt.num(v, 1) } : null} legend={[...(chartPoints.length ? [{ label: 'Scale weight', color: 'color-mix(in srgb, var(--acc) 45%, transparent)', style: 'dots' as const }, { label: 'Trend weight', color: 'var(--acc)', style: 'line' as const }] : []), ...(waistPoints.length ? [{ label: `Waist (${unitWaist})`, color: 'var(--teal)', style: 'line' as const }] : []), ...(user.settings.targetWeightKg ? [{ label: 'Goal', color: 'var(--yellow)', style: 'line' as const }] : [])]} h={250} unit={fmt.weightUnit} formatValue={v => fmt.num(v, 1)} formatDate={d => fmt.date(d, { day: 'numeric', month: 'short' })} monthName={m => new Intl.DateTimeFormat(user.locale, { month: 'short', timeZone: 'UTC' }).format(new Date(Date.UTC(2026,m,15)))} empty="Log bodyweight to see your trend" label="Bodyweight and waist" />
        </div>
        {!waistPoints.length && <p className="muted text-xs mt-2">Add waist measurements to display the second trend.</p>}
      </section>

      <section className="card">
        <div className="row-between gap-2 mb-3"><h2 className="font-semibold">Week-on-week progress</h2><span className="muted text-xs">Monday–Sunday</span></div>
        <div className="log-week-head"><span>Week</span><span>Avg. calories</span><span>Trend weight</span><span>Avg. waist</span></div>
        <div className="log-week-list">{weeks.map((w, i) => {
          const prev = weeks[i + 1]
          const delta = w.weight !== null && prev?.weight != null ? w.weight - prev.weight : null
          const kcalError = w.calories !== null && w.target !== null && w.target > 0 ? Math.abs((w.calories - w.target) / w.target) : null
          const kcalTone = statusColor(kcalError, .05, .10)
          const weightErr = delta !== null && targetRateKg !== null ? Math.abs(delta - targetRateKg) : null
          const tone = statusColor(weightErr, .15, .35)
          const daysInWeek = Math.round((ms(w.end) - ms(w.start)) / 86400000) + 1
          const fill = w.calories !== null && w.target ? Math.min(100, w.calories / (w.target * 1.3) * 100) : 0
          return <div key={w.start} className="log-week-row">
            <div className="log-week-period"><strong>{periodName(w.start)}</strong><small>{w.loggedDays}/{daysInWeek} days</small><span>{dateRange(w)}</span></div>
            <div className="log-week-cal"><strong className="num">{w.calories === null ? '—' : fmt.energy(w.calories)}</strong><small>{w.target === null ? 'Goal unavailable' : `Goal ${fmt.energy(w.target)}`}</small><div className="log-goal-track"><i className="log-goal-fill" style={{ width: `${fill}%`, background: kcalTone }} /><b /></div></div>
            <div className="log-week-weight"><strong className="num">{w.weight === null ? '—' : `${fmt.num(fmt.weightValue(w.weight),1)} ${fmt.weightUnit}`}</strong><small style={{ color: tone }}>{delta === null ? '—' : `${fmtChange(delta * (user.unitSystem === 'imperial' ? 2.20462 : 1), fmt.weightUnit, 1)} WoW`}</small></div>
            <div className="log-week-waist"><strong className="num">{w.waist === null ? '—' : `${fmt.num(user.unitSystem === 'imperial' ? w.waist / 2.54 : w.waist, 1)} ${unitWaist}`}</strong><small>Weekly average</small></div>
          </div>
        })}</div>
        <p className="muted text-xs mt-3">Green = close to target · amber = slightly off · red = materially off. Calorie status uses the target recorded for each week; weight status compares the weekly trend change with your current goal pace.</p>
      </section>
    </>}
  </div>
}
