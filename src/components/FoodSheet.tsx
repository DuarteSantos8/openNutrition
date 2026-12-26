'use client'
// Choose an amount for a food, see the nutrition for exactly that amount, and log it.
// Used for new entries, editing entries, recipes and barcode results.
import Link from 'next/link'
import { useMemo, useState, type ReactNode } from 'react'
import type { NutrientMap } from '@/lib/nutrients/registry'
import { nutrientsFor, type NutritionBasis, type Serving } from '@/lib/nutrients/calc'
import { ConversionError } from '@/lib/nutrients/units'
import type { MessageKey, T } from '@/i18n'
import { localName } from '@/i18n/locales'
import type { Entry, Food } from '@/lib/client/types'
import { foodName, shortName } from '@/lib/client/foodName'
import { foodChanged, splitRecipe, undoToast, type Logged } from './undo'
import { useKeep, useSheetDraft, type SheetDraft } from '@/lib/client/unsaved'
import { api, ApiError, invalidate, useApi } from '@/lib/client/api'
import { useApp } from './AppProvider'
import { mealIcon } from '@/lib/client/icons'
import Icon from './Icon'
import { NutrientRows } from './NutrientRows'
import { DatePill, onEnter, Sheet, Stepper, Switch, toast, errorText } from './ui'
import { addDays, localISO, PLAN_DAYS, relDay } from '@/lib/client/format'
import { convertAmount, countOf, defaultAmount, quickAmounts, stepFor, unitOptions, unitWord } from './units'

export interface SheetFood {
  foodId: string | null
  recipeId?: string | null
  name: string
  brand: string | null
  source: string
  basis: NutritionBasis
  license: string | null
  attribution: string | null
  sourceUrl?: string | null
  imageUrl?: string | null
  imageLicense?: string | null
  qualityFlags?: string[]
  scores?: { nutriscore?: string; nova?: number; allergens?: string[]; traces?: string[] }
  names?: Partial<Record<string, string>>
  status?: string
  createdBy?: string | null
  completeness?: number
  ingredientsText?: string | null
  /** the portion logged last time: the sheet starts there */
  last?: { amount: number; unit: string } | null
}

export function sheetFoodFromFood(f: Food): SheetFood {
  return {
    foodId: f.id,
    name: f.name,
    brand: f.brand,
    source: f.source,
    basis: {
      basisUnit: f.basisUnit,
      nutrients: f.nutrients,
      flags: f.nutrientFlags,
      density: f.density,
      servings: f.servings,
      defaultServingId: f.defaultServingId,
      packageQuantity: f.packageQuantity && f.packageUnit ? { quantity: f.packageQuantity, unit: f.packageUnit } : null,
    },
    license: f.license,
    attribution: f.attribution,
    sourceUrl: f.sourceUrl,
    imageUrl: f.imageUrl,
    imageLicense: f.imageLicense,
    qualityFlags: f.qualityFlags,
    scores: f.scores,
    names: f.names,
    status: f.status,
    createdBy: f.createdBy ?? null,
    completeness: f.completeness,
    ingredientsText: f.ingredientsText,
    last: f.last ? { amount: f.last.amount, unit: f.last.unit } : null,
  }
}

/** The last portion of a recent food, as "120 g" or "1 × slice", with its energy. */
export function lastPortion(f: Food, t: T, imperial: boolean): { label: string; short: string; nutrients: NutrientMap } | null {
  return f.last ? portionOf(sheetFoodFromFood(f).basis, f.last, t, imperial) : null
}

/** An amount of a food or recipe as a label, with what is in it. */
export function portionOf(b: NutritionBasis, last: { amount: number; unit: string }, t: T, imperial: boolean): { label: string; short: string; nutrients: NutrientMap } {
  const opt = unitOptions(b, t, imperial).find((o) => o.value === last.unit)
  const n = Math.round(last.amount * 100) / 100
  const s = last.unit.startsWith('serving:') && last.unit !== 'serving:entry' ? b.servings?.find((x) => `serving:${x.id}` === last.unit) : undefined
  const grams = s && s.unit !== 'serving' ? s.quantity * last.amount : null
  const total = grams === null ? undefined : `${grams < 10 ? Math.round(grams * 10) / 10 : Math.round(grams)} ${s!.unit}`
  const label = s
    ? countOf(String(n), unitWord(s.label, t), total)
    : last.unit.startsWith('serving') ? `${n} × ${opt?.label ?? t('common.serving')}` : `${n} ${opt?.label ?? last.unit}`
  // in a narrow column a long portion name says less than what it weighs
  const count = s ? countOf(String(n), unitWord(s.label, t)) : label
  const short = total && count.length > 14 ? total : count
  let nutrients: NutrientMap = {}
  try {
    nutrients = nutrientsFor(b, last).nutrients
  } catch {
    // a portion that is gone from the food: its name still helps
  }
  return { label, short, nutrients }
}

/** foods and recipes being logged right now: a double tap on + is one portion */
const onTheWay = new Set<string>()
export async function onceAtATime(id: string, run: () => Promise<void>) {
  if (onTheWay.has(id)) return
  onTheWay.add(id)
  try {
    await run()
  } finally {
    // offline and on the phone alone the answer is there before the second tap of a double tap
    setTimeout(() => onTheWay.delete(id), 500)
  }
}

/** Log a recent food again with its last portion, in one tap, with Undo. */
export const logLast = (f: Food, date: string, mealSlot: string, t: T, locale: string) => onceAtATime(f.id, () => logAsLast(f, date, mealSlot, t, locale))
async function logAsLast(f: Food, date: string, mealSlot: string, t: T, locale: string) {
  if (!f.last) return
  const b = sheetFoodFromFood(f).basis
  let nutrients
  try {
    nutrients = nutrientsFor(b, { amount: f.last.amount, unit: f.last.unit }).nutrients
  } catch {
    nutrients = undefined
  }
  const r = await api<Logged>('/api/v1/diary/entries', { hint: { name: f.name, nutrients }, body: { date, mealSlot, foodId: f.id, amount: f.last.amount, unit: f.last.unit, sourceKind: 'recent' } })
  foodChanged()
  undoToast([r], t('add.logged', { name: shortName(foodName(f, locale)) }), t)
}

export function sheetFoodFromEntry(e: Entry): SheetFood {
  const s = e.snapshot
  return {
    foodId: e.foodId,
    recipeId: e.recipeId,
    name: e.name,
    brand: e.brand,
    source: s.source,
    basis: { basisUnit: s.basisUnit, nutrients: s.nutrients, flags: s.flags, density: s.density, servings: s.servings, defaultServingId: s.defaultServingId, packageQuantity: s.packageQuantity },
    license: s.license,
    attribution: s.attribution,
  }
}

export interface FoodSheetProps {
  open: boolean
  onClose: () => void
  /** opens the entry again, for "Keep editing" after a change that was not saved */
  onReopen?: () => void
  food: SheetFood | null
  date: string
  meal: string
  /** add (default) creates an entry; edit updates `entry` */
  entry?: Entry
  sourceKind?: string
  favourite?: boolean
  onLogged?: () => void
  /** `leave` closes the sheet as a tap beside it does: a change not saved yet is offered back */
  footer?: (leave: () => void) => ReactNode
}

interface EntryDraft { id: string; amount: number | null; unit: string; mealSlot: string; day: string; estimated: boolean }

export function FoodSheet(props: FoodSheetProps) {
  const { open, onClose, entry, date, meal } = props
  const draft = useSheetDraft<EntryDraft>(props.onReopen)
  // the same product, read again from Open Food Facts while the sheet was open
  const [updated, setUpdated] = useState<SheetFood | null>(null)
  const isUpdated = !!updated && !!props.food && updated.foodId === props.food.foodId
  const food = isUpdated ? { ...updated, last: props.food!.last } : props.food
  const leave = () => {
    draft.offer()
    onClose()
  }
  return (
    <Sheet open={open} onClose={leave}>
      {food && <FoodForm key={`${entry?.id ?? ''}|${food.foodId ?? food.recipeId ?? food.name}|${date}|${meal}|${isUpdated}|${entry ? draft.again : ''}`} {...props} leave={leave} food={food} onUpdated={setUpdated} draft={draft} />}
    </Sheet>
  )
}

function FoodForm({ onClose, leave, food, date, meal, entry, sourceKind = 'search', favourite, onLogged, footer, onUpdated, draft }: FoodSheetProps & { leave: () => void; food: SheetFood; onUpdated: (f: SheetFood) => void; draft: SheetDraft<EntryDraft> }) {
  const { t, fmt, user } = useApp()
  const imperial = user.unitSystem === 'imperial'
  // the allergens this person avoids, as the label declares them
  const avoid = (food.scores?.allergens ?? []).filter((a) => user.settings.allergens?.includes(a))
  const avoidTraces = (food.scores?.traces ?? []).filter((a) => user.settings.allergens?.includes(a))
  // this person's own portions ("my scoop") join the food's servings; they load once for all foods
  const mine = useApi<{ items: (Serving & { foodId: string })[] }>('/api/v1/me/servings')
  const myHere = useMemo(() => (food.foodId ? (mine.data?.items ?? []).filter((m) => m.foodId === food.foodId) : []), [mine.data, food.foodId])
  const basis = useMemo<NutritionBasis>(() => {
    const own = (food.basis.servings ?? []).map((s) => s.id)
    const add = myHere.filter((m) => !own.includes(m.id)).map(({ foodId: _f, ...m }) => m)
    return add.length ? { ...food.basis, servings: [...(food.basis.servings ?? []), ...add] } : food.basis
  }, [food.basis, myHere])
  // a last portion in one of "my" servings is fine even before that list has loaded
  const lastOk = food.last && (food.last.unit.startsWith('serving:u-') || unitOptions(basis, t, imperial).some((o) => o.value === food.last!.unit))
  // a change to this entry that was closed without saving, taken up again
  const [back] = useState(() => (entry && draft.start?.id === entry.id ? draft.start : null))
  const initial = entry ? { amount: entry.amount, unit: entry.unit } : lastOk ? food.last! : defaultAmount(food.basis, imperial)
  const [amount, setAmount] = useState<number | null>(back ? back.amount : initial.amount)
  const [unit, setUnit] = useState(back?.unit ?? initial.unit)
  const [mealSlot, setMealSlot] = useState(back?.mealSlot ?? entry?.mealSlot ?? meal)
  const [day, setDay] = useState(back?.day ?? entry?.date ?? date)
  const [estimated, setEstimated] = useState(back?.estimated ?? entry?.estimated ?? false)
  const changed = entry && (amount !== entry.amount || unit !== entry.unit || mealSlot !== entry.mealSlot || day !== entry.date || estimated !== entry.estimated)
  const form = useKeep(entry?.id ?? null, localName(food.names, user.locale) ?? food.name, changed ? { id: entry.id, amount, unit, mealSlot, day, estimated } : null, draft)
  const [fav, setFav] = useState(!!favourite)
  const [busy, setBusy] = useState(false)

  const units = useMemo(() => unitOptions(basis, t, imperial), [basis, t, imperial])
  const [naming, setNaming] = useState<string | null>(null)
  const myUnit = myHere.find((m) => `serving:${m.id}` === unit)
  const result = useMemo(() => {
    if (!amount) return null
    try {
      return { ok: true as const, r: nutrientsFor(basis, { amount, unit }) }
    } catch (e) {
      return { ok: false as const, message: e instanceof ConversionError ? e.message : String(e) }
    }
  }, [basis, amount, unit])

  const noData = Object.keys(food.basis.nutrients).length === 0
  const basisLabel = food.basis.basisUnit === 'g' ? t('common.per100g') : food.basis.basisUnit === 'ml' ? t('common.per100ml') : t('common.perServing')
  const slots = mealSlot === 'drinks' ? [...user.settings.mealSlots, { id: 'drinks', name: t('drinks.title') }] : user.settings.mealSlots
  const mealName = slots.find((m) => m.id === mealSlot)?.name ?? mealSlot
  const changeUnit = (next: string) => {
    setAmount((a) => convertAmount(basis, a, unit, next, imperial))
    setUnit(next)
  }
  const unitShort = (u: string) => {
    const o = units.find((x) => x.value === u)
    // a quick entry is one portion of itself
    return o ? o.label : /^serving(:entry)?$/.test(u) ? t('common.serving') : u
  }
  const energy = result?.ok ? result.r.nutrients.energy : undefined

  /** "Save 32 g as my scoop": the current amount, in g or ml, as a portion of this food for me. */
  async function savePortion(label: string) {
    const eq = result?.ok ? result.r.equivalent : null
    if (!food.foodId || !eq || (eq.unit !== 'g' && eq.unit !== 'ml')) return
    try {
      const r = await api<{ serving: Serving }>('/api/v1/me/servings', { body: { foodId: food.foodId, label, quantity: Math.round(eq.quantity * 10) / 10, unit: eq.unit } })
      invalidate('/api/v1/me/servings')
      setNaming(null)
      setUnit(`serving:${r.serving.id}`)
      setAmount(1)
      toast(t('food.portionSaved', { name: label }))
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  async function removePortion(id: string) {
    try {
      await api(`/api/v1/me/servings/${id}`, { method: 'DELETE' })
      changeUnit(food.basis.basisUnit === 'ml' ? 'ml' : 'g')
      invalidate('/api/v1/me/servings')
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  const canSave = !!food.foodId && !myUnit && !!amount && result?.ok && (result.r.equivalent?.unit === 'g' || result.r.equivalent?.unit === 'ml')

  async function submit() {
    if (!amount || !result?.ok) return
    setBusy(true)
    form.start()
    try {
      let made: Logged | null = null
      let later = false
      const foodTitle = localName(food.names, user.locale) ?? food.name
      const said = food.foodId ? shortName(foodTitle) : foodTitle
      if (entry) {
        later = !!(await api<Logged>(`/api/v1/diary/entries/${entry.id}`, { method: 'PATCH', body: { amount, unit, mealSlot, date: day, estimated } })).queued
      } else {
        made = await api<Logged>('/api/v1/diary/entries', {
          hint: { name: food.name, nutrients: result.r.nutrients },
          body: {
            date: day,
            mealSlot,
            amount,
            unit,
            sourceKind,
            estimated,
            ...(food.recipeId ? { recipeId: food.recipeId } : food.foodId ? { foodId: food.foodId } : { snapshot: { name: food.name, brand: food.brand, source: food.source, basisUnit: food.basis.basisUnit, nutrients: food.basis.nutrients, servings: food.basis.servings, defaultServingId: food.basis.defaultServingId, license: food.license, attribution: food.attribution } }),
          },
        })
      }
      foodChanged()
      form.saved()
      if (food.recipeId) invalidate('/api/v1/recipes')
      if (made) undoToast([made], t('add.logged', { name: said }), t)
      else if (entry && later && entry.date !== day) toast(t('sync.pending'))
      else if (entry && (entry.mealSlot !== mealSlot || entry.date !== day)) {
        const meal = (id: string) => (id === 'drinks' ? t('drinks.title') : user.settings.mealSlots.find((s) => s.id === id)?.name)
        // all of this save, not only the meal
        const was = { mealSlot: entry.mealSlot, date: entry.date, ...(amount !== entry.amount || unit !== entry.unit ? { amount: entry.amount, unit: entry.unit } : {}), ...(estimated !== entry.estimated ? { estimated: entry.estimated } : {}) }
        const back = async () => {
          try {
            await api(`/api/v1/diary/entries/${entry.id}`, { method: 'PATCH', body: was })
            foodChanged()
          } catch (e) {
            toast(errorText(e, t), true)
          }
        }
        // a meal that is no longer in the settings takes nothing back
        toast(t('entry.moved', { name: said, meal: meal(mealSlot) ?? mealSlot }) + (entry.date !== day ? ` · ${relDay(day, t, fmt.date)}` : ''), false, meal(entry.mealSlot) ? { label: t('common.undo'), run: () => void back() } : undefined)
      } else toast(t('common.saved'))
      onLogged?.()
      if (form.here()) onClose()
    } catch (e) {
      toast(errorText(e, t), true)
      form.failed()
    } finally {
      setBusy(false)
    }
  }

  async function split(e: Entry) {
    setBusy(true)
    try {
      await splitRecipe(e, t)
      onClose()
    } catch (err) {
      // the answer may have got lost on the way: show what the diary really holds now
      foodChanged()
      toast(err instanceof ApiError && err.code === 'recipe_changed' ? t('recipe.splitChanged') : errorText(err, t), true)
    } finally {
      setBusy(false)
    }
  }

  async function refresh() {
    setBusy(true)
    try {
      const r = await api<{ food: Food; found: boolean }>(`/api/v1/foods/${food.foodId}/refresh`, { method: 'POST' })
      if (r.found) {
        onUpdated(sheetFoodFromFood(r.food))
        invalidate('/api/v1/foods/')
      }
      toast(t(r.found ? 'food.refreshed' : 'food.refreshNone'))
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  }

  async function toggleFav() {
    if (!food.foodId) return
    const next = !fav
    setFav(next)
    try {
      await api(`/api/v1/favourites/${food.foodId}`, { method: next ? 'PUT' : 'DELETE' })
      invalidate('/api/v1/favourites')
    } catch {
      setFav(!next)
    }
  }

  // a catalogue food with gaps (a scan without carbs, say) can be copied and filled in as your own
  const ownFood = food.source === 'user' && food.createdBy === user.id
  const canCopy = !!food.foodId && !food.recipeId && !ownFood && (food.basis.basisUnit === 'g' || food.basis.basisUnit === 'ml')
  const gaps = (['energy', 'protein', 'carbohydrate', 'fat'] as const).some((k) => food.basis.nutrients[k] === undefined)
  const macro = (c: 'protein' | 'carbohydrate' | 'fat', color: string) => {
    const v = result?.ok ? result.r.nutrients[c] : undefined
    return (
      <div className="fs-macro" style={{ '--c': color } as React.CSSProperties}>
        <span className="fs-macro-v num">{v === undefined ? <span className="miss">?</span> : fmt.num(v, v < 10 ? 1 : 0)}<small> g</small></span>
        <span className="fs-macro-l">{t(`nutrient.${c}` as MessageKey)}</span>
      </div>
    )
  }

  return (
    <>
      <div className="flex items-start gap-3 mb-3">
        {food.imageUrl && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={food.imageUrl} alt="" width={52} height={52} className="rounded-[10px] object-cover bg-surface-2 flex-none" style={{ width: 52, height: 52 }} loading="lazy" referrerPolicy="no-referrer" />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="!mb-0.5 leading-tight">{localName(food.names, user.locale) ?? food.name}</h3>
          <div className="small muted truncate">{[food.brand, ownFood ? t('food.yours') : food.source === 'user' && !food.createdBy ? null : food.source === 'csv' && food.attribution ? food.attribution.split(': ')[0] : (t(`source.${food.source}` as MessageKey) ?? food.source), food.status === 'pending' && t('food.pending')].filter(Boolean).join(' · ')}</div>
          {avoid.length > 0 && (
            <div className="banner bad mt-1.5 !mb-0" role="alert"><Icon name="warning" /><span>{t('allergen.warn', { list: avoid.map((a) => t(`allergen.${a}` as MessageKey)).join(', ') })}</span></div>
          )}
          {avoid.length === 0 && avoidTraces.length > 0 && (
            <div className="banner mt-1.5 !mb-0" role="note"><Icon name="warning" /><span>{t('allergen.warnTraces', { list: avoidTraces.map((a) => t(`allergen.${a}` as MessageKey)).join(', ') })}</span></div>
          )}
          {(food.scores?.allergens?.length || food.scores?.traces?.length) ? (
            <div className="small muted mt-1">
              {food.scores.allergens?.length ? t('allergen.contains', { list: food.scores.allergens.map((a) => t(`allergen.${a}` as MessageKey)).join(', ') }) : ''}
              {food.scores.allergens?.length && food.scores.traces?.length ? ' · ' : ''}
              {food.scores.traces?.length ? t('allergen.traces', { list: food.scores.traces.map((a) => t(`allergen.${a}` as MessageKey)).join(', ') }) : ''}
            </div>
          ) : null}
          {(food.scores?.nutriscore || food.scores?.nova) && (
            <div className="flex gap-1.5 mt-1.5">
              {food.scores.nutriscore && <span className={`score-badge ns-${food.scores.nutriscore}`} title={t('scores.nutriscoreHint')}>Nutri-Score {food.scores.nutriscore.toUpperCase()}</span>}
              {food.scores.nova && <span className={`score-badge nova-${food.scores.nova}`} title={t('scores.novaHint')}>NOVA {food.scores.nova} · {t(`scores.nova.${food.scores.nova}` as MessageKey)}</span>}
            </div>
          )}
        </div>
        {food.foodId && (
          <button className="iconbtn !bg-surface" onClick={toggleFav} aria-pressed={fav} aria-label={fav ? t('food.unfavourite') : t('food.favourite')}>
            <Icon name={fav ? 'starFill' : 'star'} className={fav ? 'text-[var(--yellow)]' : ''} />
          </button>
        )}
      </div>

      {noData && <div className="banner"><Icon name="warning" /><span>{t('food.noNutrition')}</span></div>}
      {food.qualityFlags?.includes('energy_inconsistent') && <div className="banner"><Icon name="warning" /><span>{t('food.energyInconsistent')}</span></div>}
      {food.qualityFlags?.includes('implausible') && <div className="banner"><Icon name="warning" /><span>{t('food.implausible')}</span></div>}

      {/* amount: stepper, unit, one-tap amounts */}
      <div
        className="fs-amount"
        data-tour="food-amount"
        onKeyDown={onEnter(submit, !busy)}
      >
        <div className="flex-1 min-w-0">
          <Stepper value={amount} onChange={setAmount} step={stepFor(unit)} min={0} max={100000} ariaLabel={t('food.amount')} />
        </div>
        <label className="pill-select">
          <span className="truncate">{unitShort(unit)}</span>
          <Icon name="chevronDown" />
          <select value={unit} onChange={(e) => changeUnit(e.target.value)} aria-label={t('food.unit')}>
            {units.map((u) => (
              <option key={u.value} value={u.value}>{u.label}</option>
            ))}
            {!units.some((u) => u.value === unit) && <option value={unit}>{unitShort(unit)}</option>}
          </select>
        </label>
      </div>
      {quickAmounts(unit).length > 0 && (
        <div className="chips fs-quick" data-tour="food-quick" role="group" aria-label={t('food.quickAmounts')}>
          {quickAmounts(unit).map((q) => (
            <button key={q} className={'chip' + (amount === q ? ' on' : '')} onClick={() => setAmount(q)}>
              {q === 0.5 ? '½' : q === 1.5 ? '1½' : fmt.num(q)}
            </button>
          ))}
        </div>
      )}

      {/* my own portions: save the amount as one, or forget the one picked */}
      {naming !== null ? (
        <form className="fs-portion" onSubmit={(e) => { e.preventDefault(); if (naming.trim()) void savePortion(naming.trim()) }}>
          <input className="field on2" autoFocus maxLength={40} value={naming} onChange={(e) => setNaming(e.target.value)} placeholder={t('food.portionPlaceholder')} aria-label={t('food.portionName')} />
          <button className="btn tinted xs" disabled={!naming.trim()}>{t('common.save')}</button>
          <button type="button" className="btn plain xs" onClick={() => setNaming(null)}>{t('common.cancel')}</button>
        </form>
      ) : canSave ? (
        <button className="btn plain xs fs-portion-btn" onClick={() => setNaming('')}>
          <Icon name="plus" /> {t('food.portionSave', { amount: result?.ok && result.r.equivalent ? fmt.grams(result.r.equivalent.quantity, result.r.equivalent.unit) : '' })}
        </button>
      ) : myUnit ? (
        <button className="btn plain xs fs-portion-btn" onClick={() => removePortion(myUnit.id)}>
          <Icon name="trash" /> {t('food.portionRemove', { name: myUnit.label })}
        </button>
      ) : null}

      {/* what this amount gives */}
      <div className="fs-sum">
        {result && !result.ok && <p className="small text-danger" role="alert">{result.message}</p>}
        <div className="fs-energy">
          <span className="num">{energy !== undefined ? fmt.energyNum(energy) : result?.ok ? <span className="miss">?</span> : '–'}</span>
          <small>{fmt.energyUnit}{result?.ok && result.r.equivalent ? ` · ${fmt.grams(result.r.equivalent.quantity, result.r.equivalent.unit)}` : ''}</small>
        </div>
        <div className="fs-macros">
          {macro('protein', 'var(--protein)')}
          {macro('carbohydrate', 'var(--carbs)')}
          {macro('fat', 'var(--fat)')}
        </div>
      </div>
      {canCopy && gaps && (
        <Link className="btn plain fs-copy" href={`/contribute?copy=${food.foodId}&date=${day}&meal=${mealSlot}`}><Icon name="pencil" /> {t('food.copyGaps')}</Link>
      )}

      {ownFood && food.foodId && (
        <Link className="btn plain fs-copy" href={`/contribute?edit=${food.foodId}`}><Icon name="pencil" /> {t('contribute.edit')}</Link>
      )}

      {/* where it goes */}
      <div className="fs-where">
        <label className="pill-select">
          <Icon name={mealIcon(mealSlot, mealName, user.settings.mealSlots.find((m) => m.id === mealSlot)?.icon)} />
          <span className="truncate">{mealName}</span>
          <Icon name="chevronDown" />
          <select value={mealSlot} onChange={(e) => setMealSlot(e.target.value)} aria-label={t('food.meal')}>
            {slots.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </label>
        <DatePill value={day} onChange={setDay} label={t('food.date')} max={addDays(localISO(), PLAN_DAYS)} format={(d) => relDay(d, t, fmt.date)} />
      </div>

      {result?.ok && (
        <details className="fold">
          <summary>{t('food.allNutrients')}</summary>
          <div className="card !bg-surface mt-2 !mb-0">
            <NutrientRows nutrients={result.r.nutrients} flags={result.r.flags} />
          </div>
        </details>
      )}
      <details className="fold">
        <summary>{t('food.more')}</summary>
        <div className="card !bg-surface mt-2 !mb-0">
          <div className="flex items-center justify-between gap-3 mb-3">
            <span className="text-[0.9375rem]">{t('food.markEstimated')}</span>
            <Switch checked={estimated} onChange={setEstimated} label={t('food.markEstimated')} />
          </div>
          <p className="small dim">
            {t('food.attribution')}: {food.attribution ?? '-'}
            {food.license ? ` · ${t('common.licence')}: ${food.license}` : ''} · {basisLabel}
            {food.completeness !== undefined ? ` · ${t('food.completeness', { pct: Math.round(food.completeness * 100) })}` : ''}
            {food.imageUrl && food.imageLicense ? ` · ${t('food.imageBy', { licence: food.imageLicense })}` : ''}
            {food.sourceUrl && (
              <>
                {' · '}
                <a href={food.sourceUrl} target="_blank" rel="noreferrer noopener">{t('common.source')}</a>
              </>
            )}
          </p>
          {food.source === 'off' && food.foodId && !entry && (
            <button className="btn plain mt-2" disabled={busy} onClick={() => void refresh()}><Icon name="arrowsCycle" /> {t('food.refresh')}</button>
          )}
          {food.source === 'user' && food.foodId && !ownFood && user.role === 'admin' && (
            <Link className="btn plain mt-2" href={`/contribute?edit=${food.foodId}`}><Icon name="pencil" /> {t('contribute.edit')}</Link>
          )}
          {canCopy && !gaps && (
            <Link className="btn plain mt-2" href={`/contribute?copy=${food.foodId}&date=${day}&meal=${mealSlot}`}><Icon name="pencil" /> {t('food.copyOwn')}</Link>
          )}
        </div>
      </details>
      {footer?.(leave)}

      <div className="sheet-foot">
        <button className="btn primary" data-tour="food-log" onClick={submit} disabled={busy || !amount || !result?.ok}>
          {busy ? t('common.loading') : entry ? t('common.save') : t('food.log')}
          {!busy && energy !== undefined && <span className="opacity-70 font-medium whitespace-nowrap">· {fmt.energy(energy)}</span>}
        </button>
        {/* what is changed here and not saved yet would get lost */}
        {entry?.recipeId && !entry.pending && amount === entry.amount && unit === entry.unit && mealSlot === entry.mealSlot && day === entry.date && estimated === entry.estimated && (
          <button className="btn plain mt-2" disabled={busy} onClick={() => void split(entry)}><Icon name="book" /> {t('recipe.split')}</button>
        )}
        {food.recipeId && !entry && (
          <Link className="btn plain mt-2" href={`/recipes/new?copy=${food.recipeId}`} onClick={onClose}><Icon name="copy" /> {t('common.duplicate')}</Link>
        )}
      </div>
    </>
  )
}
