'use client'
// Settings, Meals, Meal plan: saved meals on certain weekdays. Each shows in its meal on Today
// until it is eaten, and one tap on its circle logs it. Every change is saved at once.
import { useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { DatePill, Section, Switch } from '@/components/ui'
import { useApi } from '@/lib/client/api'
import { addDays, localISO } from '@/lib/client/format'
import type { Totals } from '@/lib/client/types'
import { newPlanId, MAX_PLAN, type MealPlanItem, type PlanPause } from '@/lib/mealPlan'
import { weekOrder, weekStartOf } from '@/lib/week'
import { usePatchMe } from './usePatchMe'

const same = (a: number[], b: number[]) => a.length === b.length && a.every((d) => b.includes(d))

export function PlanPage() {
  const { t, fmt, user } = useApp()
  const patch = usePatchMe()
  const saved = useApi<{ items: { id: string; name: string; items: unknown[]; totals: Totals }[] }>('/api/v1/saved-meals')
  const plan = user.settings.mealPlan ?? []
  const week = weekOrder(weekStartOf(user.settings))
  const slots = user.settings.mealSlots
  const [mealId, setMealId] = useState('')
  const [slot, setSlot] = useState(slots[0]?.id ?? '')
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5])

  const dayName = (d: number) => fmt.date(`2026-10-${18 + d}`, { weekday: 'short' })
  const slotName = (id: string) => slots.find((s) => s.id === id)?.name ?? id
  const daysText = (d: number[]) =>
    d.length === 7 ? t('mplan.everyDay') : same(d, [1, 2, 3, 4, 5]) ? t('mplan.weekdays') : same(d, [0, 6]) ? t('mplan.weekend') : week.filter((x) => d.includes(x)).map(dayName).join(', ')
  const save = (next: MealPlanItem[]) => patch({ settings: { mealPlan: next } })
  const set = (id: string, change: Partial<MealPlanItem>) => void save(plan.map((p) => (p.id === id ? { ...p, ...change } : p)))
  const toggle = (list: number[], d: number) => (list.includes(d) ? list.filter((x) => x !== d) : [...list, d])

  const today = localISO()
  // one that is over counts as none
  const pause = user.settings.mealPlanPause && user.settings.mealPlanPause.to >= today ? user.settings.mealPlanPause : null
  const rest = (next: PlanPause | null) => void patch({ settings: { mealPlanPause: next } })

  const meals = saved.data?.items ?? []
  // starts with a meal that is not on the plan yet
  const pick = mealId || (meals.find((m) => !plan.some((p) => p.mealId === m.id)) ?? meals[0])?.id || ''
  // lines whose saved meal is gone (deleted on another device) are left out
  const lines = plan.flatMap((p) => {
    const m = meals.find((x) => x.id === p.mealId)
    return m || !saved.data ? [{ p, m }] : []
  })

  return (
    <>
      {lines.length > 0 && (
        <Section footer={t('mplan.footer')}>
          {lines.map(({ p, m }) => (
            <div key={p.id} className="plan-line">
              <div className="lrow">
                <span className="lrow-m">
                  <span className="lrow-t clamp2">{m?.name ?? '…'}</span>
                  <span className="lrow-s">{slotName(p.slot)} · {daysText(p.days)}{m?.totals.totals.energy !== undefined ? ` · ${fmt.energy(m.totals.totals.energy)}` : ''}</span>
                </span>
                <button type="button" className="iconbtn !bg-transparent !text-[var(--red)]" onClick={() => void save(plan.filter((x) => x.id !== p.id))} aria-label={t('mplan.remove', { name: m?.name ?? '' })}>
                  <Icon name="minus" />
                </button>
              </div>
              <div className="plan-edit">
                <select className="field on2" value={p.slot} onChange={(e) => set(p.id, { slot: e.target.value })} aria-label={t('food.meal')}>
                  {slots.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
                <div className="day-chips">
                  {week.map((d) => (
                    <button key={d} type="button" className={'chip' + (p.days.includes(d) ? ' on' : '')} aria-pressed={p.days.includes(d)} disabled={p.days.length === 1 && p.days.includes(d)} onClick={() => set(p.id, { days: toggle(p.days, d) })}>
                      {dayName(d)}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ))}
        </Section>
      )}

      {lines.length > 0 && (
        <Section footer={pause ? t('mplan.pauseOn', { date: fmt.date(addDays(pause.to, 1), { weekday: 'long', day: 'numeric', month: 'long' }) }) : t('mplan.pauseHint')}>
          <div className="lrow">
            <span className="lrow-m"><span className="lrow-t">{t('mplan.pause')}</span></span>
            <Switch checked={!!pause} onChange={(on) => rest(on ? { from: today, to: addDays(today, 6) } : null)} label={t('mplan.pause')} />
          </div>
          {pause && (
            <>
              <div className="lrow">
                <span className="lrow-m"><span className="lrow-t">{t('drinks.push.from')}</span></span>
                <DatePill value={pause.from} onChange={(from) => rest({ from, to: pause.to < from ? from : pause.to })} label={`${t('mplan.pause')}: ${t('drinks.push.from')}`} format={(d) => fmt.date(d)} />
              </div>
              <div className="lrow">
                <span className="lrow-m"><span className="lrow-t">{t('drinks.push.to')}</span></span>
                <DatePill value={pause.to} onChange={(to) => rest({ from: pause.from > to ? to : pause.from, to })} label={`${t('mplan.pause')}: ${t('drinks.push.to')}`} format={(d) => fmt.date(d)} />
              </div>
            </>
          )}
        </Section>
      )}

      <Section title={t('mplan.add')} footer={meals.length ? (lines.length ? undefined : t('mplan.footer')) : undefined}>
        {saved.data && !meals.length ? (
          <p className="lrow small muted">{t('mplan.noSaved')}</p>
        ) : (
          <div className="plan-edit !pt-3">
            <select className="field on2" value={pick} onChange={(e) => setMealId(e.target.value)} aria-label={t('mplan.meal')}>
              {meals.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
            <select className="field on2" value={slot} onChange={(e) => setSlot(e.target.value)} aria-label={t('food.meal')}>
              {slots.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <div className="day-chips">
              {week.map((d) => (
                <button key={d} type="button" className={'chip' + (days.includes(d) ? ' on' : '')} aria-pressed={days.includes(d)} onClick={() => setDays((x) => toggle(x, d))}>
                  {dayName(d)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="btn tinted"
              disabled={!pick || !slot || !days.length || plan.length >= MAX_PLAN}
              onClick={() => {
                // the same meal stays chosen, for a second slot
                setMealId(pick)
                void save([...plan, { id: newPlanId(), mealId: pick, slot, days }])
              }}
            >
              <Icon name="plus" /> {t('mplan.addGo', { days: days.length ? daysText(days) : '…' })}
            </button>
          </div>
        )}
      </Section>
    </>
  )
}
