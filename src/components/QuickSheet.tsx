'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { AiEstimateStep } from './AiEstimateStep'
import { useApp } from './AppProvider'
import Icon from './Icon'
import { undoToast, type Logged } from './undo'
import { errorText, NumberInput, Sheet, toast } from './ui'
import { api, invalidate } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'
import type { Entry } from '@/lib/client/types'

const FIELDS = ['energy', 'protein', 'carbohydrate', 'fat'] as const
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
  const [estimating, setEstimating] = useState(false)
  const close = () => { setEstimating(false); onClose() }
  return (
    <Sheet open={open} onClose={close} title={t(estimating ? 'estimate.title' : entry ? 'entry.correct' : 'add.quickTitle')}>
      {open && <QuickForm key={entry?.id ?? 'new'} onClose={close} date={date} meal={meal} entry={entry} estimating={estimating} setEstimating={setEstimating} />}
    </Sheet>
  )
}

function QuickForm({ onClose, date, meal, entry, estimating, setEstimating }: { onClose: () => void; date: string; meal: string; entry?: Entry; estimating: boolean; setEstimating: (on: boolean) => void }) {
  const { t, user } = useApp()
  const router = useRouter()
  const kj = user.energyUnit === 'kj'
  const had = entry?.snapshot.nutrients ?? {}
  const [name, setName] = useState(entry?.name ?? '')
  const [first] = useState<Values>(() => Object.fromEntries(FIELDS.map((k) => [k, had[k] === undefined ? null : Math.round(had[k]! * (k === 'energy' && kj ? 4.184 : 1) * 10) / 10])) as Values)
  const [vals, setVals] = useState<Values>(first)
  const [busy, setBusy] = useState(false)
  // 4 kcal per g protein and carbs, 9 per g fat, when the energy was left empty
  // only with all three: a missing one is unknown, not zero
  const fromMacros = vals.energy === null && vals.protein !== null && vals.carbohydrate !== null && vals.fat !== null ? Math.round(vals.protein * 4 + vals.carbohydrate * 4 + vals.fat * 9) : null

  function save() {
    // what is not on this form (fibre, iron) stays as it was, and so does a number nobody touched
    const nutrients: Record<string, number> = { ...(had as Record<string, number>) }
    for (const k of FIELDS) {
      const v = vals[k]
      if (v === first[k] && v !== null) continue
      if (v === null) delete nutrients[k]
      else nutrients[k] = k === 'energy' && kj ? v / 4.184 : v
    }
    // only macros off a label or a menu: the energy follows from them
    if (nutrients.energy === undefined && fromMacros !== null) nutrients.energy = fromMacros
    // no name needed: "Quick entry" is a fine label for a number off a menu
    return log(name.trim() || t('add.quickTitle'), nutrients)
  }
  async function log(label: string, nutrients: Record<string, number>) {
    setBusy(true)
    try {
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
      <NumberInput id={'q-' + k} value={vals[k]} onChange={(v) => setVals((s) => ({ ...s, [k]: v }))} placeholder="–" className="t-in num" autoFocus={!entry && k === 'energy'} />
      <span className="t-u">{k === 'energy' ? (kj ? 'kJ' : 'kcal') : 'g'}</span>
    </label>
  )
  if (estimating) {
    return (
      <AiEstimateStep
        onBack={() => setEstimating(false)}
        busy={busy}
        onLog={(x) => void log(x.name, x.nutrients)}
        onUse={(x) => {
          // the AI's numbers go into the form, to look over before logging
          const n = x.nutrients
          setName(x.name)
          setVals({
            energy: n.energy !== undefined ? Math.round(kj ? n.energy * 4.184 : n.energy) : null,
            protein: n.protein ?? null,
            carbohydrate: n.carbohydrate ?? null,
            fat: n.fat ?? null,
          })
          setEstimating(false)
        }}
      />
    )
  }
  return (
    <>
      <p className="small muted mb-3">{t(entry ? 'entry.correctHint' : 'add.quickHint')}</p>
      {!entry && <button type="button" className="btn tinted mb-3" onClick={() => setEstimating(true)}><Icon name="sparkles" /> {t('estimate.button')}</button>}
      <input className="field on2 mb-3" value={name} maxLength={200} onChange={(e) => setName(e.target.value)} placeholder={t('add.quickName')} aria-label={t('common.name')} />
      <div className="sect-b !bg-surface mb-1">
        {field('energy', t('nutrient.energy'))}
        {field('protein', t('nutrient.protein'))}
        {field('carbohydrate', t('nutrient.carbohydrate'))}
        {field('fat', t('nutrient.fat'))}
      </div>
      {fromMacros !== null && <p className="small muted mb-1">{t('add.fromMacros', { kcal: kj ? `${Math.round(fromMacros * 4.184)} kJ` : `${fromMacros} kcal` })}</p>}
      <div className="sheet-foot">
        <button className="btn primary" disabled={busy || Object.values(vals).every((v) => v === null)} onClick={() => void save()}>{t(entry ? 'common.save' : 'food.log')}</button>
      </div>
    </>
  )
}
