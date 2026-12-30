'use client'

import './foodlog.css'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { FoodSheet, sheetFoodFromEntry } from '@/components/FoodSheet'
import Icon from '@/components/Icon'
import { nutrientIcon } from '@/lib/client/icons'
import { Empty, ErrorBox, Skeleton, toast } from '@/components/ui'
import { api, invalidate, useApi } from '@/lib/client/api'
import { addDays, localISO } from '@/lib/client/format'
import type { Day, Entry } from '@/lib/client/types'

type WeeklyDay = {
  date: string
  logged: boolean
  values: Partial<Record<'energy' | 'protein' | 'carbohydrate' | 'fat' | 'fibre', number>>
  targets: Partial<Record<'energy' | 'protein' | 'carbohydrate' | 'fat' | 'fibre', number>>
  partial: string[]
}

const mondayOf = (date: string) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7))
const NUTRIENTS = [
  { key: 'protein', label: 'Protein', unit: 'g', color: '#d33b62' },
  { key: 'carbohydrate', label: 'Carbs', unit: 'g', color: '#6f269b' },
  { key: 'fat', label: 'Fat', unit: 'g', color: '#9b6b26' },
  { key: 'fibre', label: 'Fiber', unit: 'g', color: '#7f9b26' },
] as const

export function FoodLogContent({ embedded = false }: { embedded?: boolean }) {
  const { t, fmt, user } = useApp()
  const router = useRouter()
  const params = useSearchParams()
  const today = localISO()
  const requestedDate = params.get('date')
  const date = requestedDate && /^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ? requestedDate : today
  const weekStart = mondayOf(date)
  const weekEnd = addDays(weekStart, 6)
  const day = useApi<Day>(`/api/v1/diary/${date}`)
  const week = useApi<{ days: WeeklyDay[] }>(`/api/v1/analytics/rings?from=${weekStart}&to=${weekEnd}`)
  const [editing, setEditing] = useState<Entry | null>(null)
  const selected = week.data?.days.find((d) => d.date === date)
  const totals = selected?.values
  const targets = selected?.targets
  const energy = totals?.energy
  const energyGoal = targets?.energy
  const weekDays = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i))
  const weekLabel = `${fmt.date(weekStart, { day: 'numeric', month: 'short' })} – ${fmt.date(weekEnd, { day: 'numeric', month: 'short' })}`

  const setDate = (next: string) => {
    const base = embedded ? '/' : '/log'
    router.replace(next === today ? base : `${base}?date=${next}`, { scroll: false })
  }
  const amountLabel = (entry: Entry) => {
    const amount = fmt.num(entry.amount, 2)
    return entry.unit.startsWith('serving') ? `${amount} ${t('common.serving')}` : `${amount} ${entry.unit}`
  }

  async function removeEntry(entry: Entry) {
    try {
      await api(`/api/v1/diary/entries/${entry.id}`, { method: 'DELETE' })
      invalidate('/api/v1/diary/', '/api/v1/analytics/')
      toast(t('common.deleted'))
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), true)
    }
  }

  return (
    <div className="food-log-page food-log-compact">
      {!embedded && (
        <header className="hdr food-log-header">
          <div>
            <h1>{t('tab.foodLog')}</h1>
            <div className="sub">{fmt.date(date, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</div>
          </div>
          <Link href="/settings" className="iconbtn" aria-label={t('tab.settings')}><Icon name="gear" /></Link>
        </header>
      )}

      <section className="food-log-week" aria-label="Choose day">
        <div className="food-log-week-heading">
          <button className="iconbtn" onClick={() => setDate(addDays(weekStart, -7))} aria-label="Previous week"><Icon name="chevronLeft" /></button>
          <strong>{weekLabel}</strong>
          <button className="iconbtn" onClick={() => setDate(addDays(weekStart, 7))} aria-label="Next week" disabled={addDays(weekStart, 7) > mondayOf(today)}><Icon name="chevronRight" /></button>
        </div>
        <div className="food-log-week-grid">
          {weekDays.map((d) => {
            const item = week.data?.days.find((x) => x.date === d)
            const consumed = item?.values.energy
            const goal = item?.targets.energy
            const pct = consumed !== undefined && goal ? Math.min(100, Math.max(0, consumed / goal * 100)) : 0
            const weekday = fmt.date(d, { weekday: 'short' }).replace('.', '')
            return (
              <button key={d} className={`food-log-day${d === date ? ' is-selected' : ''}${d === today ? ' is-today' : ''}`} onClick={() => setDate(d)} aria-pressed={d === date}>
                <span className="food-log-day-name">{weekday}</span>
                <span className="food-log-day-number">{Number(d.slice(8, 10))}</span>
                <span className="food-log-day-track"><i style={{ width: `${pct}%` }} /></span>
                <span className="food-log-day-dot">{item?.logged ? '•' : ''}</span>
              </button>
            )
          })}
        </div>
      </section>

      <section className="food-log-summary card">
        <div className="food-log-metric-grid">
          <div className="food-log-metric">
            <div className="food-log-metric-line">
              <span className="food-log-nutrient-label" aria-label="Calories" title="Calories"><Icon name={nutrientIcon('energy')} /></span>
              <strong>{energy === undefined ? '—' : fmt.energyNum(energy)} <small>/ {energyGoal === undefined ? '—' : fmt.energyNum(energyGoal)}</small></strong>
            </div>
            <div className="food-log-nutrient-track"><i style={{ width: `${energyGoal && energy !== undefined ? Math.min(100, Math.max(0, energy / energyGoal * 100)) : 0}%`, background: '#264d9b' }} /></div>
          </div>
          {NUTRIENTS.map((n) => {
            const value = totals?.[n.key]
            const goal = targets?.[n.key]
            const pct = value !== undefined && goal ? Math.min(100, Math.max(0, value / goal * 100)) : 0
            return <div className="food-log-metric" key={n.key}>
              <div className="food-log-metric-line">
                <span className="food-log-nutrient-label" aria-label={n.label} title={n.label}><Icon name={nutrientIcon(n.key)} /></span>
                <strong>{value === undefined ? '—' : fmt.num(value, 0)} <small>/ {goal === undefined ? '—' : fmt.num(goal, 0)}</small></strong>
              </div>
              <div className="food-log-nutrient-track"><i style={{ width: `${pct}%`, background: n.color }} /></div>
            </div>
          })}
        </div>
      </section>

      
      {day.error && <ErrorBox error={day.error} onRetry={day.reload} t={t} stale={!!day.data} />}
      {!day.data && !day.error && <><Skeleton h={76} /><Skeleton h={76} /></>}
      {day.data && day.data.meals.every((meal) => meal.entries.length === 0) && <Empty icon="bowl" title={t('dash.emptyDay')} />}

      {day.data?.meals.map((meal) => (
        <section className="food-log-meal card" key={meal.id}>
          <div className="food-log-meal-head">
            <div className="food-log-meal-title"><span className="food-log-meal-icon"><Icon name="utensils" /></span><h3 className="food-log-meal-name">{meal.name}</h3></div>
            <div className="food-log-meal-meta">
              {meal.entries.length ? (
                <span>
                  {meal.entries.length} logged · {meal.subtotal.totals.energy === undefined ? '—' : fmt.energy(meal.subtotal.totals.energy)}
                  {' · '}<span className="food-log-macro-value"><Icon name={nutrientIcon('protein')} />{meal.subtotal.totals.protein === undefined ? '—' : fmt.num(meal.subtotal.totals.protein, 0)}</span>
                  {' '}<span className="food-log-macro-value"><Icon name={nutrientIcon('carbohydrate')} />{meal.subtotal.totals.carbohydrate === undefined ? '—' : fmt.num(meal.subtotal.totals.carbohydrate, 0)}</span>
                  {' '}<span className="food-log-macro-value"><Icon name={nutrientIcon('fat')} />{meal.subtotal.totals.fat === undefined ? '—' : fmt.num(meal.subtotal.totals.fat, 0)}</span>
                  {' '}<span className="food-log-macro-value"><Icon name={nutrientIcon('fibre')} />{meal.subtotal.totals.fibre === undefined ? '—' : fmt.num(meal.subtotal.totals.fibre, 0)}</span>
                </span>
              ) : <span>{t('meal.empty')}</span>}
              <Link href={`/add?date=${date}&meal=${meal.id}`} className="food-log-add-meal" aria-label={t('dash.addTo', { meal: meal.name })}><Icon name="plus" /></Link>
            </div>
          </div>
          {meal.entries.map((entry) => (
            <div className="food-log-entry" key={entry.id}>
              <button className="food-log-entry-main" onClick={() => entry.pending ? toast(t('sync.pending')) : setEditing(entry)}>
                <span className="food-log-entry-name">{entry.name}</span>
                <span className="food-log-entry-detail">
                  <span className="food-log-entry-nutrition">
                    {entry.nutrients.energy === undefined ? '—' : fmt.energyNum(entry.nutrients.energy)} cal
                    <span className="food-log-entry-separator">|</span>
                    <span className="food-log-macro-value"><Icon name={nutrientIcon('protein')} />{entry.nutrients.protein === undefined ? '—' : fmt.num(entry.nutrients.protein, 0)}</span>
                    {' '}<span className="food-log-macro-value"><Icon name={nutrientIcon('carbohydrate')} />{entry.nutrients.carbohydrate === undefined ? '—' : fmt.num(entry.nutrients.carbohydrate, 0)}</span>
                    {' '}<span className="food-log-macro-value"><Icon name={nutrientIcon('fat')} />{entry.nutrients.fat === undefined ? '—' : fmt.num(entry.nutrients.fat, 0)}</span>
                    {' '}<span className="food-log-macro-value"><Icon name={nutrientIcon('fibre')} />{entry.nutrients.fibre === undefined ? '—' : fmt.num(entry.nutrients.fibre, 0)}</span>
                    <span className="food-log-entry-separator">|</span>
                  </span>
                  <span className="food-log-entry-amount">{amountLabel(entry)}</span>
                  {entry.estimated ? <span className="food-log-entry-estimated"> · {t('food.estimated')}</span> : null}
                </span>
              </button>
              <button className="food-log-entry-remove" onClick={() => void removeEntry(entry)} aria-label={t('common.delete')}><Icon name="xmark" /></button>
            </div>
          ))}
        </section>
      ))}

      <FoodSheet open={!!editing} onClose={() => setEditing(null)} food={editing ? sheetFoodFromEntry(editing) : null} entry={editing ?? undefined} date={date} meal={editing?.mealSlot ?? user.settings.mealSlots[0]?.id ?? 'breakfast'} />
    </div>
  )
}

