'use client'
import { useRouter } from 'next/navigation'
import { useState } from 'react'
import { useApp } from './AppProvider'
import { undoToast, type Logged } from './undo'
import Icon from './Icon'
import { errorText, NumberInput, Sheet, toast } from './ui'
import { mealPrompt, NO_NAME, parsePasted, sumPasted, type PastedItem } from '@/lib/aiText'
import { useKeep, useSheetDraft, type SheetDraft } from '@/lib/client/unsaved'
import { api, invalidate } from '@/lib/client/api'
import { copyText } from '@/lib/client/clipboard'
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
export function QuickSheet({ open, onClose, onReopen, date, meal, entry, name }: { open: boolean; onClose: () => void; /** opens this sheet again, for "Keep editing" */ onReopen: () => void; date: string; meal: string; entry?: Entry; /** already typed into the search */ name?: string }) {
  const { t } = useApp()
  const draft = useSheetDraft<QuickDraft>(onReopen)
  return (
    <Sheet open={open} onClose={() => { draft.offer(); onClose() }} title={t(entry ? 'entry.correct' : 'add.quickTitle')}>
      {open && <QuickForm key={`${entry?.id ?? 'new'}|${draft.again}`} onClose={onClose} date={date} meal={meal} entry={entry} typed={name} draft={draft} />}
    </Sheet>
  )
}

interface QuickDraft { date: string; meal: string; name: string; vals: Values; answer: string | null; read: PastedItem[] | null; more: Record<string, number>; before: Values; mine: Partial<Record<Field | 'name', boolean>> }

function QuickForm({ onClose, date: day, meal: slot, entry, typed, draft }: { onClose: () => void; date: string; meal: string; entry?: Entry; typed?: string; draft: SheetDraft<QuickDraft> }) {
  const { t, fmt, user } = useApp()
  const router = useRouter()
  const kj = user.energyUnit === 'kj'
  const had = entry?.snapshot.nutrients ?? {}
  const [back] = useState(draft.start)
  // taken up again, it goes where it was opened, whatever the page behind shows by now
  const { date, meal } = back ?? { date: day, meal: slot }
  const [name, setName] = useState(back?.name ?? entry?.name ?? typed ?? '')
  const [first] = useState<Values>(() => Object.fromEntries(FIELDS.map((k) => [k, had[k] === undefined ? null : Math.round(had[k]! * (k === 'energy' && kj ? 4.184 : 1) * 10) / 10])) as Values)
  const [vals, setVals] = useState<Values>(back?.vals ?? first)
  const [busy, setBusy] = useState(false)
  // the answer of the person's own AI chat (#142): null until the question was copied
  const [answer, setAnswer] = useState<string | null>(back?.answer ?? null)
  const [read, setRead] = useState<PastedItem[] | null>(back?.read ?? null)
  /** what that answer knows and this form has no field for: shown, and logged with the rest */
  const [more, setMore] = useState<Record<string, number>>(back?.more ?? {})
  /** the numbers from before the question: what the answer does not say stays */
  const [before, setBefore] = useState(back?.before ?? first)
  /** typed or corrected since: no answer changes these again */
  const [mine, setMine] = useState<Partial<Record<Field | 'name', boolean>>>(back?.mine ?? (typed ? { name: true } : {}))
  const changed = name.trim() !== (entry?.name ?? typed ?? '').trim() || !!answer?.trim() || FIELDS.some((k) => vals[k] !== first[k])
  const form = useKeep(entry?.id ?? null, name, changed ? { date, meal, name, vals, answer, read, more, before, mine } : null, draft)
  // 4 kcal per g protein and carbs, 9 per g fat, when the energy was left empty
  // only with all three: a missing one is unknown, not zero
  const fromMacros = vals.energy === null && vals.protein !== null && vals.carbohydrate !== null && vals.fat !== null ? Math.round(vals.protein * 4 + vals.carbohydrate * 4 + vals.fat * 9 + (more.alcohol ?? 0) * 7) : null

  async function save() {
    // what is not on this form (fibre, iron) stays as it was, and so does a number nobody touched
    const nutrients: Record<string, number> = { ...(had as Record<string, number>), ...more }
    for (const k of FIELDS) {
      const v = vals[k]
      if (v === first[k] && v !== null) continue
      if (v === null) delete nutrients[k]
      else nutrients[k] = k === 'energy' && kj ? v / 4.184 : v
    }
    // only macros off a label or a menu: the energy follows from them
    if (nutrients.energy === undefined && fromMacros !== null) nutrients.energy = fromMacros
    setBusy(true)
    form.start()
    try {
      // no name needed: "Quick entry" is a fine label for a number off a menu
      const label = name.trim() || t('add.quickTitle')
      if (entry) {
        await api(`/api/v1/diary/entries/${encodeURIComponent(entry.id)}`, { method: 'PATCH', body: { custom: { name: label, nutrients } } })
        invalidate('/api/v1/diary/', '/api/v1/analytics/')
        form.saved()
        toast(t('common.saved'))
        if (form.here()) onClose()
        return
      }
      const made = await api<Logged>('/api/v1/diary/entries', { body: { date, mealSlot: meal, custom: { name: label, nutrients }, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true } })
      invalidate('/api/v1/diary/', '/api/v1/analytics/')
      form.saved()
      undoToast([made], t('add.logged', { name: label }), t)
      if (!form.here()) return
      onClose()
      router.push(date === localISO() ? '/' : `/?date=${date}`)
    } catch (e) {
      toast(errorText(e, t), true)
      form.failed()
    } finally {
      setBusy(false)
    }
  }
  async function ask() {
    let language = 'English'
    try {
      language = new Intl.DisplayNames(['en'], { type: 'language' }).of(user.locale) ?? language
    } catch {}
    const ok = await copyText(mealPrompt(language, name))
    if (!ok) return toast(t('common.copyFailed'), true)
    setBefore(vals)
    setMine(name.trim() ? { name: true } : {})
    setAnswer('')
  }
  /** Read again with every change: an answer may come in pieces, or a better one after it. */
  function take(text: string) {
    setAnswer(text)
    const items = parsePasted(text)
    setRead(items)
    const { energy, protein, carbohydrate, fat, ...rest } = items ? sumPasted(items) : {}
    const or = (v: number | undefined, k: Field) => (mine[k] ? vals[k] : (v ?? before[k]))
    setVals({ energy: or(energy === undefined ? undefined : Math.round(energy * (kj ? 4.184 : 1)), 'energy'), protein: or(protein, 'protein'), carbohydrate: or(carbohydrate, 'carbohydrate'), fat: or(fat, 'fat') })
    setMore(Object.fromEntries(Object.entries(rest).filter(([, v]) => v > 0)))
    // what the person wrote stays: it is their word for the meal
    if (!mine.name) setName(items?.length === 1 && items[0].name !== NO_NAME ? items[0].name : '')
  }
  function rename(to: string) {
    setName(to)
    setMine((m) => ({ ...m, name: !!to.trim() }))
  }
  function edit(k: Field, v: number | null) {
    const next = { ...vals, [k]: v }
    setVals(next)
    setMine((m) => ({ ...m, [k]: v !== null }))
    // all of them emptied: starting over, without what is left of the answer
    if (Object.values(next).every((x) => x === null)) setMore({})
  }

  const field = (k: Field, label: string) => (
    <label key={k} className="lrow t-row" htmlFor={'q-' + k}>
      <span className="lrow-m"><span className="lrow-t">{label}</span></span>
      <NumberInput id={'q-' + k} value={vals[k]} onChange={(v) => edit(k, v)} placeholder="–" className="t-in num" autoFocus={!entry && k === 'energy'} />
      <span className="t-u">{k === 'energy' ? (kj ? 'kJ' : 'kcal') : 'g'}</span>
    </label>
  )
  return (
    <>
      <p className="small muted mb-3">{t(entry ? 'entry.correctHint' : 'add.quickHint')}</p>
      <input className="field on2 mb-3" value={name} maxLength={200} onChange={(e) => rename(e.target.value)} placeholder={t('add.quickName')} aria-label={t('common.name')} />
      {!entry && answer === null && (
        <div className="flex flex-wrap items-center gap-2 mb-3">
          <span className="small muted flex-[1_1_9rem]">{t('add.askHint')}</span>
          <button type="button" className="btn tinted xs !w-auto shrink-0" onClick={() => void ask()}><Icon name="copy" /> {t('add.askAi')}</button>
        </div>
      )}
      {answer !== null && (
        <>
          <textarea
            className="field on2 mb-1"
            rows={2}
            autoFocus
            value={answer}
            placeholder={t('add.askPaste')}
            aria-label={t('add.askPaste')}
            onChange={(e) => {
              take(e.target.value)
              // pasted and read: the keyboard makes room for the numbers
              if ((e.nativeEvent as InputEvent).inputType === 'insertFromPaste' && parsePasted(e.target.value)) e.target.blur()
            }}
          />
          <p className={'small mb-3 ' + (!read && answer.trim().length > 8 ? 'text-[var(--red-t)]' : 'muted')} role="status">
            {read ? t('add.askFilled') : t(answer.trim().length > 8 ? 'add.askUnreadable' : 'add.askCopied')}
            {read && read.length > 1 && ' ' + t('add.askSum', { list: read.map((i) => `${i.name} ${fmt.energy(i.nutrients.energy ?? 0)}`).join(', ') })}
          </p>
        </>
      )}
      <div className="sect-b !bg-surface mb-1">
        {field('energy', t('nutrient.energy'))}
        {field('protein', t('nutrient.protein'))}
        {field('carbohydrate', t('nutrient.carbohydrate'))}
        {field('fat', t('nutrient.fat'))}
      </div>
      {Object.keys(more).length > 0 && <p className="small muted mb-1">{t('add.askMore', { list: Object.entries(more).map(([k, v]) => `${t(`nutrient.${k}` as 'nutrient.fibre')} ${fmt.num(v)} ${k === 'sodium' ? 'mg' : 'g'}`).join(', ') })}</p>}
      {fromMacros !== null && <p className="small muted mb-1">{t('add.fromMacros', { kcal: kj ? `${Math.round(fromMacros * 4.184)} kJ` : `${fromMacros} kcal` })}</p>}
      <div className="sheet-foot">
        <button className="btn primary" disabled={busy || Object.values(vals).every((v) => v === null)} onClick={() => void save()}>{t(entry ? 'common.save' : 'food.log')}</button>
      </div>
    </>
  )
}
