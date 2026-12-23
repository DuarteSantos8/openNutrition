'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useApp } from './AppProvider'
import { EnergySuggestion, suggestedKcal } from './EnergySuggestion'
import { undoToast, type Logged } from './undo'
import { errorText, NumberInput, Sheet, toast } from './ui'
import { api, invalidate } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'
import type { Entry } from '@/lib/client/types'
import { alcoholGrams } from '@/lib/nutrients/units'

const FIELDS = ['protein', 'carbohydrate', 'fat', 'alcohol', 'energy'] as const
type Field = (typeof FIELDS)[number]
type Values = Record<Field, number | null>

/** Typed by hand (or estimated), so its name and numbers are the person's to correct (#116). */
export const canCorrect = (e: Entry) => !e.foodId && !e.recipeId && e.snapshot?.basisUnit === 'serving'

/**
 * A quick entry: a name and the numbers off a menu or a packet, for the whole portion. With `entry`
 * the same form corrects one that is already in the diary.
 */
export function QuickSheet({ open, onClose, date, meal, entry }: { open: boolean; onClose: () => void; date: string; meal: string; entry?: Entry }) {
  const { t } = useApp()
  return (
    <Sheet open={open} onClose={onClose} title={t(entry ? 'entry.correct' : 'add.quickTitle')}>
      {open && <QuickForm key={entry?.id ?? 'new'} onClose={onClose} date={date} meal={meal} entry={entry} />}
    </Sheet>
  )
}

function QuickForm({ onClose, date, meal, entry }: { onClose: () => void; date: string; meal: string; entry?: Entry }) {
  const { t, fmt, user } = useApp()
  const router = useRouter()
  const kj = user.energyUnit === 'kj'
  const had = entry?.snapshot.nutrients ?? {}
  const [name, setName] = useState(entry?.name ?? '')
  const [first] = useState<Values>(() => Object.fromEntries(FIELDS.map((k) => [k, had[k] === undefined ? null : Math.round(had[k]! * (k === 'energy' && kj ? 4.184 : 1) * 10) / 10])) as Values)
  const [vals, setVals] = useState<Values>(first)
  const [busy, setBusy] = useState(false)
  // a drink: % vol and how much of it, instead of grams of alcohol
  const [vol, setVol] = useState<number | null>(null)
  const [ml, setMl] = useState<number | null>(null)
  const alcohol = vol !== null ? (ml !== null ? alcoholGrams(ml, vol) : null) : vals.alcohol
  // what the values typed so far add up to, one still empty counting as nothing: an energy left empty
  // is filled with it on saving
  const suggested = suggestedKcal({ protein: vals.protein, carbohydrate: vals.carbohydrate, fat: vals.fat, fibre: had.fibre, alcohol })
  const fromMacros = vals.energy === null ? suggested : null
  // what will be logged, on the button as when a food is logged
  const energy = vals.energy === null ? fromMacros : vals.energy === first.energy && had.energy !== undefined ? had.energy : kj ? vals.energy / 4.184 : vals.energy
  const inUnit = (kcal: number) => (kj ? `${Math.round(kcal * 4.184)} kJ` : `${kcal} kcal`)

  async function save() {
    // what is not on this form (fibre, iron) stays as it was, and so does a number nobody touched
    const nutrients: Record<string, number> = { ...(had as Record<string, number>) }
    for (const k of FIELDS) {
      const v = vals[k]
      if (v === first[k] && v !== null) continue
      if (v === null) delete nutrients[k]
      else nutrients[k] = k === 'energy' && kj ? v / 4.184 : v
    }
    if (vol !== null && alcohol !== null) nutrients.alcohol = alcohol
    // only macros off a label or a menu: the energy follows from them
    if (nutrients.energy === undefined && fromMacros !== null) nutrients.energy = fromMacros
    setBusy(true)
    try {
      // no name needed: "Quick entry" is a fine label for a number off a menu
      const label = name.trim() || t('add.quickTitle')
      if (entry) {
        await api(`/api/v1/diary/entries/${encodeURIComponent(entry.id)}`, { method: 'PATCH', body: { custom: { name: label, nutrients } } })
        invalidate('/api/v1/diary/', '/api/v1/analytics/')
        toast(t('common.saved'))
        onClose()
        return
      }
      const made = await api<Logged>('/api/v1/diary/entries', { body: { date, mealSlot: meal, custom: { name: label, nutrients }, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true } })
      invalidate('/api/v1/diary/', '/api/v1/analytics/')
      undoToast([made], t('add.logged', { name: label }), t)
      onClose()
      router.push(date === localISO() ? '/' : `/?date=${date}`)
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  }
  const field = (k: Field, label: string) => (
    <label key={k} className="lrow t-row" htmlFor={'q-' + k}>
      <span className="lrow-m"><span className="lrow-t">{label}</span></span>
      <NumberInput id={'q-' + k} value={vals[k]} onChange={(v) => setVals((s) => ({ ...s, [k]: v }))} placeholder="–" className="t-in num" autoFocus={!entry && k === 'protein'} />
      <span className="t-u">{k === 'energy' ? (kj ? 'kJ' : 'kcal') : 'g'}</span>
    </label>
  )
  return (
    <>
      <p className="small muted mb-3">{t(entry ? 'entry.correctHint' : 'add.quickHint')}</p>
      <input className="field on2 mb-3" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder={t('add.quickName')} aria-label={t('common.name')} />
      <div className="sect-b !bg-surface mb-1">
        {field('protein', t('nutrient.protein'))}
        {field('carbohydrate', t('nutrient.carbohydrate'))}
        {field('fat', t('nutrient.fat'))}
        <label className="lrow t-row" htmlFor="q-alcohol">
          <span className="lrow-m"><span className="lrow-t">{t('nutrient.alcohol')}</span></span>
          <NumberInput id="q-alcohol" value={vals.alcohol} onChange={(v) => {
            setVals((s) => ({ ...s, alcohol: v }))
            if (v !== null) setVol(null)
          }} placeholder={vol !== null && alcohol !== null ? String(Math.round(alcohol * 10) / 10) : '–'} className="t-in num" />
          <span className="t-u">g</span>
        </label>
        <label className="lrow t-row" htmlFor="q-vol">
          <span className="lrow-m"><span className="lrow-t">{t('nutrient.alcohol')} (% vol)</span></span>
          <NumberInput id="q-vol" value={vol} onChange={(v) => {
            setVol(v)
            if (v !== null) setVals((s) => ({ ...s, alcohol: null }))
          }} placeholder="–" className="t-in num" />
          <span className="t-u">%</span>
        </label>
        {vol !== null && (
          <label className="lrow t-row" htmlFor="q-ml">
            <span className="lrow-m"><span className="lrow-t">{t('food.amount')}</span></span>
            <NumberInput id="q-ml" value={ml} onChange={setMl} placeholder="–" className="t-in num" />
            <span className="t-u">ml</span>
          </label>
        )}
        {field('energy', t('nutrient.energy'))}
      </div>
      {suggested !== null && (
        <EnergySuggestion
          text={t(fromMacros !== null ? 'add.fromMacros' : 'add.suggestedKcal', { kcal: inUnit(suggested) })}
          onUse={() => setVals((s) => ({ ...s, energy: kj ? Math.round(suggested * 4.184) : suggested }))}
        />
      )}
      <div className="sheet-foot">
        <button className="btn primary" disabled={busy || (Object.values(vals).every((v) => v === null) && alcohol === null) || (vol !== null && ml === null)} onClick={() => void save()}>
          {t(entry ? 'common.save' : 'food.log')}
          {energy !== null && <span className="opacity-70 font-medium">· {fmt.energy(energy)}</span>}
        </button>
      </div>
    </>
  )
}
