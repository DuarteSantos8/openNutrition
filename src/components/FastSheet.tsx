'use client'
// The one sheet for a fast's times: start or end at another time, edit one, add a past one. Plus the goal picker.
import { useState } from 'react'
import { useApp } from './AppProvider'
import Icon from './Icon'
import { Sheet, Stepper, errorText, toast } from './ui'
import { api, ApiError, invalidate } from '@/lib/client/api'
import { addDays, localISO } from '@/lib/client/format'
import { GOAL_MAX, GOAL_MIN, GOAL_PRESETS, HOUR, START_BACK_DAYS, type Fast } from '@/lib/fasting'
import type { T } from '@/i18n'

export type FastSheetMode = { kind: 'start' } | { kind: 'end'; fast: Fast } | { kind: 'edit'; fast: Fast } | { kind: 'add' }

/** The fasts API with the device's time zone, which decides which day a late meal belongs to. */
export function fastsPath(rest = '', extra = '') {
  const tz = encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone ?? '')
  return `/api/v1/fasts${rest}?tz=${tz}${extra}`
}

export function fastError(e: unknown, t: T): string {
  if (e instanceof ApiError) {
    if (e.code === 'fast_overlap') return t('fast.err.overlap')
    if (e.code === 'fast_future') return t('fast.err.future')
    if (e.code === 'fast_order') return t('fast.err.order')
    if (e.code === 'fast_too_old') return t('fast.err.old', { n: START_BACK_DAYS })
    // edits and deletes are not kept for later like starting and ending are
    if (e.offline) return t('fast.err.offline')
  }
  return errorText(e, t)
}

/** "19:42", with the day in front when it is not today. */
export function useFastTime() {
  const { t, fmt } = useApp()
  return (v: string | number) => {
    const d = new Date(v)
    const day = localISO(d)
    const today = localISO(new Date())
    if (day === today) return fmt.time(d)
    const name = day === addDays(today, -1) ? t('common.yesterday') : day === addDays(today, 1) ? t('common.tomorrow') : fmt.date(day)
    return `${name} ${fmt.time(d)}`
  }
}

/** ISO <-> the value of a datetime-local field, in the phone's own time. */
const toField = (v: string | number) => {
  const d = new Date(v)
  return `${localISO(d)}T${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
const fromField = (s: string) => {
  const d = new Date(s)
  return Number.isNaN(d.getTime()) ? null : d
}

export function GoalPicker({ value, onChange }: { value: number | null; onChange: (v: number | null) => void }) {
  const { t } = useApp()
  const preset = (h: number | null) => h !== null && (GOAL_PRESETS as readonly number[]).includes(h)
  const [own, setOwn] = useState(value !== null && !preset(value))
  const chip = (on: boolean, label: string, run: () => void) => (
    <button key={label} type="button" role="radio" aria-checked={on} className={'chip' + (on ? ' on' : '')} onClick={run}>{label}</button>
  )
  return (
    <>
      <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={t('fast.goal')}>
        {GOAL_PRESETS.map((h) => chip(!own && value === h, t('fast.len', { h }), () => { setOwn(false); onChange(h) }))}
        {chip(own, t('fast.custom'), () => { setOwn(true); if (value === null) onChange(36) })}
        {chip(!own && value === null, t('fast.noGoal'), () => { setOwn(false); onChange(null) })}
      </div>
      {own && (
        <div className="mt-3" style={{ maxWidth: 190 }}>
          <Stepper value={value} onChange={(v) => v !== null && onChange(Math.min(GOAL_MAX, Math.max(GOAL_MIN, v)))} min={GOAL_MIN} max={GOAL_MAX} unit="h" ariaLabel={t('fast.goal')} />
        </div>
      )}
    </>
  )
}

interface Props {
  mode: FastSheetMode | null
  onClose: () => void
  onStart?: (at: string) => Promise<void>
  onEnd?: (f: Fast, at: string) => Promise<void>
  onDelete?: (f: Fast) => void
  /** after an edit or a new past fast */
  onSaved?: () => void
}

export function FastSheet(p: Props) {
  const { t } = useApp()
  const title = p.mode && { start: t('fast.startTitle'), end: t('fast.endTitle'), edit: t('fast.editTitle'), add: t('fast.addPast') }[p.mode.kind]
  return (
    <Sheet open={p.mode !== null} onClose={p.onClose} title={title ?? undefined}>
      {p.mode && <Form {...p} mode={p.mode} />}
    </Sheet>
  )
}

function Form({ mode, onClose, onStart, onEnd, onDelete, onSaved }: Props & { mode: FastSheetMode }) {
  const { t, user } = useApp()
  const fast = 'fast' in mode ? mode.fast : null
  const usual = user.settings.fasting ? user.settings.fasting.goalHours : 16
  const [opened] = useState(() => Date.now())
  const start0 = fast ? toField(fast.startedAt) : toField(mode.kind === 'add' ? opened - 24 * HOUR : opened)
  const end0 = toField(fast?.endedAt ?? (mode.kind === 'add' ? opened - 8 * HOUR : opened))
  const [start, setStart] = useState(start0)
  const [end, setEnd] = useState(end0)
  const [goal, setGoal] = useState<number | null>(fast ? fast.goalHours : usual)
  const [note, setNote] = useState(fast?.note ?? '')
  const [busy, setBusy] = useState(false)
  const withStart = mode.kind !== 'end'
  const withEnd = mode.kind === 'end' || mode.kind === 'add' || (mode.kind === 'edit' && !!fast?.endedAt)
  const details = mode.kind === 'edit' || mode.kind === 'add'

  // the fields know minutes; a time nobody touched keeps its seconds
  const s = fast && start === start0 ? new Date(fast.startedAt) : fromField(start)
  const e = fast?.endedAt && end === end0 ? new Date(fast.endedAt) : fromField(end)
  const wrong = withEnd && s && e && e <= s ? t('fast.err.order') : (withStart && s && s.getTime() > opened + 5 * 60_000) || (withEnd && e && e.getTime() > opened + 5 * 60_000) ? t('fast.err.future') : null

  async function save() {
    if (busy || !s || !e) return
    setBusy(true)
    try {
      if (mode.kind === 'start') await onStart?.(s.toISOString())
      else if (mode.kind === 'end') await onEnd?.(mode.fast, e.toISOString())
      else {
        if (mode.kind === 'add') await api('/api/v1/fasts', { hint: { name: t('fast.title') }, body: { startedAt: s.toISOString(), endedAt: e.toISOString(), goalHours: goal, note } })
        else
          await api(fastsPath('/' + mode.fast.id), {
            method: 'PATCH',
            body: { goalHours: goal, note, ...(start !== start0 ? { startedAt: s.toISOString() } : {}), ...(withEnd && end !== end0 ? { endedAt: e.toISOString() } : {}) },
          })
        // it is saved: close first, whatever happens to the rest
        onClose()
        invalidate('/api/v1/fasts')
        onSaved?.()
        return toast(t('common.saved'))
      }
      onClose()
    } catch (err) {
      toast(fastError(err, t), true)
      setBusy(false)
    }
  }

  const max = toField(opened)
  const field = (label: string, value: string, set: (v: string) => void) => (
    <label className="lrow !flex-wrap gap-y-1.5">
      <span className="lrow-m" style={{ minWidth: '4.5rem' }}><span className="lrow-t">{label}</span></span>
      <input type="datetime-local" className="timef" value={value} max={max} onChange={(ev) => ev.target.value && set(ev.target.value)} aria-label={label} />
    </label>
  )
  return (
    <>
      <div className="sect-b mb-3">
        {withStart && field(t('fast.startAt'), start, setStart)}
        {withEnd && field(t('fast.endAt'), end, setEnd)}
      </div>
      {wrong && <p className="small mb-3 text-[var(--red-t)]" role="alert">{wrong}</p>}
      {details && (
        <>
          <span className="lbl">{t('fast.goal')}</span>
          <div className="mb-3"><GoalPicker value={goal} onChange={setGoal} /></div>
          <textarea className="field mb-3 w-full" rows={2} maxLength={500} value={note} onChange={(ev) => setNote(ev.target.value)} placeholder={t('note.title')} aria-label={t('note.title')} />
        </>
      )}
      <div className="flex gap-2">
        {mode.kind === 'edit' && onDelete && <button type="button" className="btn danger" onClick={() => { onClose(); onDelete(mode.fast) }}><Icon name="trash" /> {t('common.delete')}</button>}
        <button type="button" className="btn primary flex-1" disabled={busy || !!wrong || !s || !e} onClick={() => void save()}>{mode.kind === 'start' ? t('fast.start') : mode.kind === 'end' ? t('fast.end') : t('common.save')}</button>
      </div>
    </>
  )
}
