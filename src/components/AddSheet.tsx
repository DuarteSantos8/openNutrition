'use client'
// The "+" sheet is for tracking, not for setting things up: the four ways to log food, the
// supplements still due today (one tap each), the foods eaten recently and today's weight.
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useState } from 'react'
import Icon from './Icon'
import { foodChanged, undoToast, type Logged } from './undo'
import { useApp } from './AppProvider'
import { DrinkSheet, quickWater } from './DrinkSheet'
import { FoodSheet, logLast, onceAtATime, sheetFoodFromFood, type SheetFood } from './FoodSheet'
import { FoodRow } from './FoodRow'
import { RecipeRow, type RecipeDto } from './OwnMeals'
import { DatePill, NumberInput, onEnter, Sheet, toast, errorText } from './ui'
import { doseText, takeDoses } from './doses'
import { api, invalidate, useApi } from '@/lib/client/api'
import { foodWaiting } from '@/lib/client/outbox'
import { usualMeal } from '@/lib/client/mealTimes'
import { forMeal, mergeRecent } from '@/lib/client/recent'
import { addDays, dayOf, localISO, PLAN_DAYS, relDay } from '@/lib/client/format'
import { shortName } from '@/lib/client/foodName'
import { isLogged, plannedOn } from '@/lib/mealPlan'
import { mealIcon } from '@/lib/client/icons'
import type { Food, StackItem, Totals } from '@/lib/client/types'

/** The meal of the hour: the usual ids when they exist, else the slot at the same position. */
export function defaultMeal(slots: { id: string }[]): string {
  const h = new Date().getHours()
  const ids = slots.map((s) => s.id)
  const usual = usualMeal(ids, h)
  if (usual) return usual
  const pick = h < 10 ? 'breakfast' : h < 15 ? 'lunch' : h < 21 ? 'dinner' : 'snacks'
  if (ids.includes(pick)) return pick
  if (!ids.length) return 'breakfast'
  // custom slots ("Vor dem Training", ...): spread the day over them in their order
  const pos = h < 10 ? 0 : h < 15 ? 1 / 3 : h < 21 ? 2 / 3 : 1
  return ids[Math.min(ids.length - 1, Math.round(pos * (ids.length - 1)))]
}

export function AddSheet({ open, onClose, date, meal }: { open: boolean; onClose: () => void; date?: string; meal?: string }) {
  const { t, fmt, user } = useApp()
  const router = useRouter()
  const params = useSearchParams()
  // where it goes stands at the top and can be changed there; each time the sheet opens it starts from the hour again
  const [own, setOwn] = useState<{ date?: string; meal?: string }>({})
  const [was, setWas] = useState(open)
  if (open !== was) {
    setWas(open)
    if (open) setOwn({})
  }
  const d = own.date ?? date ?? params.get('date') ?? localISO()
  const m = own.meal ?? meal ?? defaultMeal(user.settings.mealSlots)
  const here = user.settings.mealSlots.find((s) => s.id === m)
  const [food, setFood] = useState<SheetFood | null>(null)
  const [weight, setWeight] = useState<number | null>(null)
  const [drink, setDrink] = useState(false)
  const water = async (n: number) => {
    try {
      undoToast([await quickWater(n, d, t)], t('drinks.logged', { ml: fmt.volume(n), name: t('drinks.kind.water') }), t)
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  // what changes the height of the sheet is there before it opens: coming later it moved the drinks away
  // under the finger. Asked for once the screen below has what it needs, then kept fresh like the rest.
  const [soon, setSoon] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setSoon(true), 1500)
    return () => clearTimeout(id)
  }, [])
  const ready = open || soon
  const stack = useApi<{ items: StackItem[] }>(open ? `/api/v1/stack?date=${d}` : null)
  const recent = useApi<{ items: Food[]; recipes?: RecipeDto[] }>(ready ? '/api/v1/foods/recent' : null)
  const again = recent.data ? forMeal(mergeRecent(recent.data.items, recent.data.recipes ?? []), m, (ms, days) => d === localISO() && (days ? days.includes(d) : dayOf(new Date(ms)) === d)).slice(0, 4) : []
  const saved = useApi<{ items: { id: string; name: string; items: unknown[]; totals: Totals }[] }>(ready ? '/api/v1/saved-meals' : null)
  const prev = useApi<{ meals: { id: string; entries: { name: string }[]; subtotal: Totals }[] }>(open ? `/api/v1/diary/${addDays(d, -1)}` : null)
  // copying the day before onto a day that has food would put breakfast there twice
  const day = useApi<{ meals: { id: string; entries: { savedMealId?: string | null; mealSlot: string }[] }[] }>(open ? `/api/v1/diary/${d}` : null)
  // (without a connection a day that was never opened has no answer: nothing was logged on this device then)
  const emptyMeal = (day.data ? !day.data.meals.find((x) => x.id === m)?.entries.length : !!day.error?.offline) && !foodWaiting(d, m)
  // the chosen meal as it was the day before; the whole day only where that meal has nothing to offer
  // (a planned meal waiting there is what will be eaten, see Today)
  const plans = plannedOn(user.settings.mealPlan, d, user.settings.mealPlanPause).filter((p) => saved.data?.items.some((x) => x.id === p.mealId) && !isLogged(p, (day.data?.meals ?? []).flatMap((x) => x.entries)))
  const plan = plans.some((p) => p.slot === m)
  const before = emptyMeal && !plan ? prev.data?.meals.find((x) => x.id === m && x.entries.length) : undefined
  const nothingYet = (day.data ? day.data.meals.every((x) => !x.entries.length) : !!day.error?.offline) && !foodWaiting(d)
  const today = localISO()
  // nobody weighs themselves tomorrow
  const weighDay = d < today ? d : today
  const weights = useApi<{ items: { date: string; weightKg: number }[] }>(open ? `/api/v1/body-weights?from=${addDays(weighDay, -90)}&to=${weighDay}` : null)
  const last = weights.data?.items.at(-1)
  const prevCount = !nothingYet ? 0 : prev.data?.meals.reduce((a, x) => a + x.entries.length, 0) ?? 0
  async function logMeal({ id, name, totals }: { id: string; name: string; totals: Totals }) {
    try {
      const r = await api<Logged>(`/api/v1/saved-meals/${id}/log`, { hint: { name, nutrients: totals.totals }, body: { date: d, mealSlot: m } })
      foodChanged()
      undoToast([r], t('add.logged', { name }), t)
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  const repeatYesterday = (meal?: string) => onceAtATime(`copy ${d} ${meal ?? ''}`, async () => {
    if (foodWaiting(d, meal)) return
    try {
      const r = await api<Logged>('/api/v1/diary/copy', { body: { fromDate: addDays(d, -1), toDate: d, fromMeal: meal, toMeal: meal, missing: true } })
      foodChanged()
      onClose()
      undoToast([r], r.queued ? t('sync.pending') : t(r.entries?.length ? 'meal.copied' : 'meal.nothingNew', { n: r.entries?.length ?? 0 }), t)
    } catch (e) {
      toast(errorText(e, t), true)
    }
  })
  const go = (path: string) => {
    onClose()
    router.push(path)
  }
  const q = `?date=${d}&meal=${m}`
  const items = [
    { icon: 'magnifier', label: t('dash.quick.food'), path: `/add${q}`, tint: 'var(--blue)' },
    { icon: 'barcode', label: t('dash.quick.scan'), path: `/scan${q}`, tint: 'var(--orange)' },
    { icon: 'camera', label: t('dash.quick.photo'), path: `/photo${q}`, tint: 'var(--purple)' },
    { icon: 'pill', label: t('dash.quick.supplement'), path: `/supplements?log=1&date=${d}`, tint: 'var(--green)' },
  ]
  const due = (stack.data?.items ?? []).flatMap((i) => i.today.doses.filter((x) => !x.taken).map((x) => ({ i, x }))).sort((a, b) => a.x.time.localeCompare(b.x.time))

  const dose = ({ i, x }: (typeof due)[number]) => ({ supplementId: i.supplementId, servings: x.servings, date: d, scheduledTime: x.time })
  async function saveWeight() {
    if (!weight) return
    try {
      await api('/api/v1/body-weights', { body: { date: weighDay, weightKg: user.unitSystem === 'imperial' ? weight / 2.2046226218 : weight } })
      invalidate('/api/v1/analytics/', '/api/v1/body-weights')
      setWeight(null)
      toast(t('common.saved'))
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }

  return (
    <>
      <Sheet open={open} onClose={onClose} title={t('track.title')}>
        <div className="fs-where">
          <label className="pill-select">
            <Icon name={mealIcon(m, here?.name, here?.icon)} />
            <span className="truncate">{here?.name ?? m}</span>
            <Icon name="chevronDown" />
            <select value={m} onChange={(e) => setOwn({ ...own, meal: e.target.value })} aria-label={t('food.meal')}>
              {user.settings.mealSlots.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <DatePill value={d} onChange={(v) => setOwn({ ...own, date: v })} label={t('food.date')} max={addDays(localISO(), PLAN_DAYS)} format={(v) => relDay(v, t, fmt.date)} />
        </div>
        <div className="grid grid-cols-4 gap-2 max-[359px]:gap-1.5 mb-4">
          {items.map((i) => (
            <button key={i.path} className="flex flex-col items-center gap-2 min-w-0 rounded-[var(--r-card)] bg-surface py-3.5 press" onClick={() => go(i.path)}>
              <span className="qa-i" style={{ '--tint': i.tint } as React.CSSProperties}>
                <Icon name={i.icon} />
              </span>
              {/* "Supplement" and "Integratore" are wider than a quarter of a 320 px phone; four tiles in a row
                  also cannot take Text size "Largest", so these labels stop growing at 13 px and may break */}
              <span className="text-[min(0.8125rem,13px)] max-[380px]:text-[min(0.75rem,12px)] max-[380px]:tracking-[-0.02em] max-[359px]:text-[11px] max-[359px]:tracking-[-0.02em] leading-tight text-center max-w-full [overflow-wrap:anywhere]">{i.label}</span>
            </button>
          ))}
        </div>

        {due.length > 0 && (
          <>
            <div className="sec-t !mt-0">
              <span className="h-ic"><Icon name="pill" />{t('track.due')}</span>
              {due.length > 1 && <button className="btn plain xs !px-0" onClick={() => void takeDoses(due.slice(0, 4).map(dose), t)}><Icon name="checkCircle" /> {t('supp.takeAll', { n: Math.min(due.length, 4) })}</button>}
            </div>
            <section className="sect-b mb-4">
              {due.slice(0, 4).map(({ i, x }) => (
                <div key={i.id + x.time} className="lrow">
                  <span className="lrow-m">
                    <span className="lrow-t clamp2">{i.supplement.name}</span>
                    <span className="lrow-s">{x.time} · {doseText(x.servings, i.supplement.servingQuantity, i.supplement.servingUnit, t, fmt.num)}</span>
                  </span>
                  <button className="btn tinted xs" onClick={() => void takeDoses([dose({ i, x })], t)}>{t('supp.take')}</button>
                </div>
              ))}
            </section>
          </>
        )}

        {again.length > 0 && (
          <>
            <div className="sec-t !mt-0"><span className="h-ic"><Icon name="history" />{t('track.again')}</span></div>
            <section className="sect-b mb-4">
              {again.map(({ food: f, recipe }) => recipe ? (
                <RecipeRow key={recipe.id} r={recipe} date={d} meal={m} recent onPick={(x) => { onClose(); setFood(x) }} />
              ) : (
                <FoodRow key={f.id} food={f} onClick={() => { onClose(); setFood(sheetFoodFromFood(f)) }} onQuick={() => void logLast(f, d, m, t, user.locale).catch((e) => toast(errorText(e, t), true))} />
              ))}
            </section>
          </>
        )}

        {((saved.data?.items.length ?? 0) > 0 || (prevCount > 0 && !plans.length) || before) && (
          <>
            <div className="sec-t !mt-0"><span className="h-ic"><Icon name="bowl" />{t('add.tab.meals')}</span></div>
            <section className="sect-b mb-4">
              {before ? (
                <button className="lrow tap" onClick={() => repeatYesterday(m)}>
                  <span className="lrow-i" style={{ '--tint': 'var(--indigo)' } as React.CSSProperties}><Icon name="repeat" /></span>
                  <span className="lrow-m"><span className="lrow-t">{t(d === today ? 'meal.likeYesterday' : 'meal.likeDayBefore')}</span><span className="lrow-s truncate">{before.entries.slice(0, 2).map((e) => shortName(e.name)).join(', ')}{before.entries.length > 2 && ` +${before.entries.length - 2}`} · {here?.name ?? m}</span></span>
                  {before.subtotal.totals.energy !== undefined && <span className="lrow-v num">{fmt.energyNum(before.subtotal.totals.energy)}</span>}
                </button>
              ) : prevCount > 0 && !plans.length && (
                <button className="lrow tap" onClick={() => repeatYesterday()}>
                  <span className="lrow-i" style={{ '--tint': 'var(--indigo)' } as React.CSSProperties}><Icon name="repeat" /></span>
                  <span className="lrow-m"><span className="lrow-t">{t(d === today ? 'meal.repeatYesterday' : 'meal.likeDayBefore')}</span><span className="lrow-s">{t('track.entries', { n: prevCount })}</span></span>
                </button>
              )}
              {saved.data?.items.slice(0, 3).map((x) => (
                <button key={x.id} className="lrow tap" onClick={() => logMeal(x)}>
                  <span className="lrow-i" style={{ '--tint': 'var(--teal)' } as React.CSSProperties}><Icon name="bowl" /></span>
                  <span className="lrow-m"><span className="lrow-t clamp2">{x.name}</span><span className="lrow-s">{t('track.entries', { n: x.items.length })}</span></span>
                  <span className="lrow-v num">{x.totals.totals.energy !== undefined ? fmt.energyNum(x.totals.totals.energy) : ''}</span>
                  <span className="text-acc-ink text-[1.25rem]"><Icon name="plusCircle" /></span>
                </button>
              ))}
            </section>
          </>
        )}

        <div className="sec-t !mt-0"><span className="h-ic"><Icon name="glass" />{t('drinks.title')}</span></div>
        <div className="water-actions mb-4">
          {fmt.glasses.map((g) => <button key={g} className="btn tinted" onClick={() => water(g)}>+{fmt.volume(g)}</button>)}
          <button className="btn" onClick={() => { onClose(); setDrink(true) }}><Icon name="plus" /> {t('drinks.other')}</button>
        </div>

        <div className="sec-t !mt-0"><span className="h-ic"><Icon name="scale" />{t('insights.weight')}</span>{last && <span className="small muted num">{relDay(last.date, t, fmt.date)}: {fmt.weight(last.weightKg)}</span>}</div>
        <div className="flex gap-2 mb-2" onKeyDown={onEnter(saveWeight, !!weight)}>
          <NumberInput className="field on2" value={weight} onChange={setWeight} placeholder={`${t(weighDay === today ? 'track.weightToday' : 'insights.weight')} (${fmt.weightUnit})`} ariaLabel={t('insights.weight')} />
          <button className="btn tinted sm" onClick={saveWeight} disabled={!weight}>{t('common.save')}</button>
        </div>
      </Sheet>
      <FoodSheet open={!!food} onClose={() => setFood(null)} food={food} date={d} meal={m} sourceKind={food?.recipeId ? 'recipe' : 'recent'} />
      <DrinkSheet open={drink} onClose={() => setDrink(false)} date={d} />
    </>
  )
}
