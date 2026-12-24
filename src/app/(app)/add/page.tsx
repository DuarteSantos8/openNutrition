'use client'
// Add food to a meal: the food browser with the meal set. The meal and the day sit at the top
// as pills, so logging lunch from the breakfast screen is one tap, not a trip back.
import { useSearchParams } from 'next/navigation'
import { useApp } from '@/components/AppProvider'
import { defaultMeal } from '@/components/AddSheet'
import { FoodBrowser } from '@/components/FoodBrowser'
import { mealIcon } from '@/lib/client/icons'
import Icon from '@/components/Icon'
import { DatePill, Header } from '@/components/ui'
import { addDays, localISO, PLAN_DAYS, relDay } from '@/lib/client/format'
import { useApi } from '@/lib/client/api'
import type { Day, Targets } from '@/lib/client/types'

export default function AddPage() {
  const { t, fmt, user } = useApp()
  const params = useSearchParams()
  const date = params.get('date') ?? localISO()
  const slots = user.settings.mealSlots
  // a link to a meal that was removed since would be refused when logging
  const asked = params.get('meal')
  const meal = asked === 'drinks' ? asked : (slots.find((s) => s.id === asked)?.id ?? defaultMeal(slots))
  // drinks are a list of their own, not one of the person's meals
  const names = meal === 'drinks' ? [{ id: 'drinks', name: t('drinks.title') }, ...slots] : slots
  const here = names.find((m) => m.id === meal)
  const set = (next: { date?: string; meal?: string }) => window.history.replaceState(null, '', `/add?date=${next.date ?? date}&meal=${next.meal ?? meal}`)
  return (
    <>
      <div className="add-top">
        <Header title={t('add.title')} back={{ label: t('common.back'), to: '/' }} />
        <div className="fs-where -mt-2" data-tour="add-where">
          <label className="pill-select">
            <Icon name={mealIcon(meal, here?.name, slots.find((m) => m.id === meal)?.icon)} />
            <span className="truncate">{here?.name ?? meal}</span>
            <Icon name="chevronDown" />
            <select value={meal} onChange={(e) => set({ meal: e.target.value })} aria-label={t('food.meal')}>
              {names.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
          <DatePill value={date} onChange={(d) => set({ date: d })} label={t('food.date')} max={addDays(localISO(), PLAN_DAYS)} format={(d) => relDay(d, t, fmt.date)} />
        </div>
        <LeftOver date={date} />
      </div>
      <FoodBrowser mode="log" date={date} meal={meal} />
    </>
  )
}

/**
 * What is left of the day's targets, so logging does not mean a trip back to Today to look at
 * the rings. Same totals as Today (food and supplements); refreshes after every log because the
 * diary cache is invalidated. What is over its target stands apart, with its own word.
 */
function LeftOver({ date }: { date: string }) {
  const { t, fmt } = useApp()
  const day = useApi<Day>(`/api/v1/diary/${date}`)
  const tg = useApi<{ current: Targets | null }>(`/api/v1/me/targets?date=${date}`).data?.current
  const totals = day.data?.totals.combined
  if (!tg || !totals) return null
  const items: { k: string; label: string; left: number; text: (v: number) => string }[] = []
  const add = (c: 'energy' | 'protein' | 'carbohydrate' | 'fat', label: string, text: (v: number) => string) => {
    const goal = tg[c]
    if (!goal) return
    items.push({ k: c, label, left: goal - (totals.totals[c] ?? 0), text })
  }
  add('energy', '', (v) => fmt.energy(v))
  add('protein', t('macro.p'), (v) => `${fmt.num(v, 0)} g`)
  add('carbohydrate', t('macro.c'), (v) => `${fmt.num(v, 0)} g`)
  add('fat', t('macro.f'), (v) => `${fmt.num(v, 0)} g`)
  if (!items.length) return null
  return (
    <p className="add-left small" aria-live="polite" data-tour="add-left">
      {([['add.left', items.filter((i) => i.left >= 0)], ['add.over', items.filter((i) => i.left < 0)]] as const).map(([word, list]) => list.length > 0 && (
        <span key={word} className={`add-left-g${word === 'add.over' ? ' over' : ''}`}>
          <span className="muted">{t(word)}</span>
          {list.map((i) => (
            <span key={i.k} className="num">
              {i.label && <b>{i.label} </b>}
              {i.text(Math.abs(Math.round(i.left)))}
            </span>
          ))}
        </span>
      ))}
    </p>
  )
}
