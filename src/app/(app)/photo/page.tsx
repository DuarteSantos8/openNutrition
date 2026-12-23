'use client'
// Meal photo -> AI suggestions -> the user corrects foods and amounts -> diary.
// Nothing is saved without the explicit "Save" below. Nutrients come from the catalogue.
import { NoteStrip } from '@/components/NoteStrip'
import { useLoggingAt } from '@/lib/client/mealNoteContext'
import { uuid } from '@/lib/client/uuid'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { defaultMeal } from '@/components/AddSheet'
import { FoodPicker } from '@/components/FoodPicker'
import Icon from '@/components/Icon'
import { foodChanged, undoToast, type Logged } from '@/components/undo'
import { OwnFoodsSwitch } from '@/components/OwnFoodsSwitch'
import { DatePill, ErrorBox, Header, NumberInput, Skeleton, toast, errorText } from '@/components/ui'
import { api, ApiError, useApi } from '@/lib/client/api'
import { foodName } from '@/lib/client/foodName'
import { localISO, relDay } from '@/lib/client/format'
import { nutrientsFor } from '@/lib/nutrients/calc'
import { apiFetch } from '@/lib/client/transport'
import type { Food } from '@/lib/client/types'
import type { MessageKey } from '@/i18n'

interface Match {
  id: string
  name: string
  names?: Partial<Record<string, string>>
  brand: string | null
  source: string
  basisUnit: 'g' | 'ml' | 'serving'
  nutrients: Food['nutrients']
  servings: Food['servings']
  defaultServingId: string | null
}
interface Candidate {
  name: string
  label?: string | null
  estimatedGrams: number | null
  portionDescription: string | null
  confidence: 'low' | 'medium' | 'high'
  notes: string | null
  matches: Match[]
  estimate?: Estimate | null
}
/** the AI's own numbers for `grams` of a food, or for the portion as a whole */
interface Estimate {
  grams: number | null
  nutrients: Record<string, number>
}
interface Kept {
  name: string
  label: string
  foodId: string | null
  amount: number | null
  estimate: Estimate | null
  match: Match | null
}
interface Analysis {
  id: string
  provider: string
  model: string
  status: 'pending' | 'done' | 'failed' | 'confirmed' | 'discarded'
  error: string | null
  errorCode?: string | null
  createdAt: string
  hasPhoto: boolean
  /** while it is pending, and after it failed, only what was asked is in here */
  result: { isFood?: boolean; uncertainties?: string[]; candidates?: Candidate[]; weight?: number | null; scaled?: boolean; ownOnly?: boolean; refines?: string | null; kept?: Kept[]; removed?: string[] } | null
}
interface AiStatus {
  enabled: boolean
  available: boolean
  provider: string
  model: string | null
  thirdParty: boolean
  consentRequired: boolean
  canConfigure?: boolean
  photoRetentionDays?: number
}
interface Item {
  key: string
  /** the AI's English name, to recognise the food when it looks again */
  name: string
  label: string
  confidence?: Candidate['confidence']
  portion?: string | null
  matches: Match[]
  match: Match | null
  /** used while there is no match */
  estimate: Estimate | null
  amount: number | null
  /** changed or added by hand: looking again leaves it alone */
  mine: boolean
}

const OZ = 28.349523125
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/** The list to check, from an answer: what the person had fixed before, then what the AI found. */
function itemsOf(a: Analysis, kept: Item[], removed: string[] = []): Item[] {
  const found = (a.result?.candidates ?? []).filter((c) => !kept.some((k) => sameName(k.name, c.name)) && !removed.some((n) => sameName(n, c.name)))
  return [
    ...kept,
    ...found.map((c) => {
      const match = c.matches[0] ?? null
      const estimate = c.estimate ?? null
      // on the scale, a food the AI has no weight for stays open; otherwise 100 g is a start
      const grams = c.estimatedGrams ?? (a.result?.weight ? null : (match ? null : estimate?.grams) ?? 100)
      return { key: uuid(), name: c.name, label: c.label || c.name, confidence: c.confidence, portion: c.portionDescription, matches: c.matches, match, estimate, amount: match?.basisUnit === 'serving' ? 1 : grams, mine: false }
    }),
  ]
}
const itemsKept = (list: Kept[] = []): Item[] => list.map((k) => ({ key: uuid(), name: k.name, label: k.label, matches: k.match ? [k.match] : [], match: k.match, estimate: k.estimate, amount: k.amount, mine: true }))

/** The photo the server keeps for this person (Settings, how long photos are kept). */
async function keptPhoto(id: string): Promise<Blob> {
  const r = await apiFetch(`/api/v1/ai/analyses/${id}/photo`)
  if (!r.ok) throw new ApiError(r.status, 'not_found', 'The photo is gone')
  return r.blob()
}

/** Shrink big phone photos before upload; the server validates and re-encodes anyway. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const c = document.createElement('canvas')
    c.width = Math.round(bmp.width * scale)
    c.height = Math.round(bmp.height * scale)
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height)
    return await new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('encode'))), 'image/jpeg', 0.85))
  } catch {
    return file
  }
}

function unitFor(m: Match) {
  return m.basisUnit === 'serving' ? 'serving' : m.basisUnit
}

export default function PhotoPage() {
  const { t, fmt, user } = useApp()
  const router = useRouter()
  const params = useSearchParams()
  const [date, setDate] = useState(params.get('date') ?? localISO())
  const [meal, setMeal] = useState(params.get('meal') ?? defaultMeal(user.settings.mealSlots))
  useLoggingAt(date, meal)
  const status = useApi<AiStatus>('/api/v1/ai/status')
  const [preview, setPreview] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  const [analysis, setAnalysis] = useState<Analysis | null>(null)
  const [items, setItems] = useState<Item[]>([])
  const [picker, setPicker] = useState<{ key: string | null; query: string } | null>(null)
  const [saving, setSaving] = useState(false)

  // a slow (local) model answers later: the page polls, and ?a= brings you back to it
  const [pending, setPending] = useState<Analysis | null>(null)
  const [resume, setResume] = useState(() => params.get('a'))
  const [now, setNow] = useState(0)

  // what the camera cannot see; both optional
  const imperial = user.unitSystem === 'imperial'
  const [note, setNote] = useState('')
  const [weight, setWeight] = useState<number | null>(null)
  // looking at the same photo again; `id` once the answer takes longer. The list stays usable.
  const [again, setAgain] = useState<{ id: string | null } | null>(null)
  const [correction, setCorrection] = useState('')
  const [removed, setRemoved] = useState<{ name: string; label: string }[]>([])
  // foods taken off the list since the last look was asked for: the answer must not bring them back
  const takenOff = useRef<string[]>([])
  const [hasBlob, setHasBlob] = useState(false)
  const [estimating, setEstimating] = useState<string | null>(null)
  /** the photo as it was sent, for another look; gone after a reload */
  const photo = useRef<Blob | null>(null)
  /** one upload at a time, also when two taps come before the page has drawn */
  const sending = useRef(false)
  /** counts up when an answer that is still on its way is no longer wanted */
  const run = useRef(0)
  useEffect(() => () => void run.current++, [])

  const drop = (id: string) => void api(`/api/v1/ai/analyses/${id}`, { method: 'DELETE' }).catch(() => {})

  /** Another look is finished: its list replaces the old one, or the old one stays. */
  function applyAgain(a: Analysis) {
    setAgain(null)
    if (a.status !== 'done' || !a.result?.isFood) {
      if (a.status === 'done') drop(a.id)
      remember(a.result?.refines ?? null)
      const why = a.status === 'failed' ? errorText(new ApiError(502, a.errorCode ?? 'ai_failed', a.error ?? ''), t) : ''
      toast(`${t('photo.again.failed')} ${why}`.trim(), true)
      return
    }
    if (a.result.refines) drop(a.result.refines)
    if (a.hasPhoto) setPreview((p) => (p?.startsWith('/api/') ? `/api/v1/ai/analyses/${a.id}/photo` : p))
    remember(a.id)
    setAnalysis(a)
    setItems((cur) => itemsOf(a, cur.filter((i) => i.mine), [...(a.result?.removed ?? []), ...takenOff.current]))
    setCorrection('')
    toast(t('photo.again.done'))
  }

  async function lookAgain() {
    if (!analysis || sending.current || again || !correction.trim()) return
    sending.current = true
    const mine = ++run.current
    setAgain({ id: null })
    takenOff.current = []
    // coming back before the answer is there finds the list as it is now
    remember(analysis.id)
    try {
      const blob = photo.current ?? (await keptPhoto(analysis.id))
      const said = correction.toLowerCase()
      const r = await upload(blob, {
        note: correction,
        weight: analysis.result?.weight ?? null,
        ownOnly: !!user.settings.aiOwnFoodsOnly,
        previous: analysis.id,
        kept: items.filter((i) => i.mine).slice(0, 40).map((i) => ({ name: i.name, label: i.label, foodId: i.match?.id ?? null, amount: i.amount, unit: i.match ? unitFor(i.match) : 'g', grams: i.match?.basisUnit === 'serving' ? null : i.amount, estimate: i.match ? null : i.estimate })),
        // a food that was taken out stays out, unless the person now writes about it
        removed: removed.filter((x) => !said.includes(x.name.toLowerCase()) && !said.includes(x.label.toLowerCase())).slice(-40).map((x) => x.name),
      })
      if (mine !== run.current) return drop(r.id)
      if (r.status === 'pending') {
        remember(r.id)
        setAgain({ id: r.id })
      } else applyAgain(r)
    } catch (e) {
      if (mine !== run.current) return
      setAgain(null)
      toast(`${t('photo.again.failed')} ${errorText(e, t)}`, true)
    } finally {
      if (mine === run.current) sending.current = false
    }
  }

  function stopAgain() {
    if (!again) return
    run.current++
    sending.current = false
    if (again.id) drop(again.id)
    setAgain(null)
    remember(analysis?.id ?? null)
  }

  async function estimateFor(it: Item) {
    if (estimating) return
    setEstimating(it.key)
    try {
      const { estimates } = await api<{ estimates: (Estimate | null)[] }>('/api/v1/ai/estimate', { body: { foods: [{ name: it.name.slice(0, 120), grams: it.amount || null }] } })
      const e = estimates[0]
      if (!e) return toast(t('photo.estimate.none'), true)
      set(it.key, { estimate: e })
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setEstimating(null)
    }
  }
  const set = (key: string, patch: Partial<Item>) => setItems((s) => s.map((x) => (x.key === key ? { ...x, ...patch } : x)))

  function apply(a: Analysis) {
    setPending(null)
    if (a.status === 'failed') {
      setError(new ApiError(502, a.errorCode ?? 'ai_failed', (a.error ?? '') + (a.error?.endsWith('.') ? '' : '.')))
      return
    }
    if (a.status !== 'done' || !a.result) return
    setAnalysis(a)
    setRemoved((a.result.removed ?? []).map((name) => ({ name, label: name })))
    setCorrection('')
    setItems(itemsOf(a, itemsKept(a.result.kept)))
  }
  function remember(id: string | null) {
    const u = new URL(window.location.href)
    if (id) u.searchParams.set('a', id)
    else u.searchParams.delete('a')
    window.history.replaceState(window.history.state, '', u)
  }

  useEffect(() => {
    if (!resume) return
    let gone = false
    api<{ analysis: Analysis }>(`/api/v1/ai/analyses/${resume}`)
      .then(async ({ analysis: a }) => {
        if (gone) return
        const old = a.result?.refines
        if (old && (a.status === 'pending' || a.status === 'failed')) {
          // left while the AI was looking again: the list as it was, with what had been changed
          const before = (await api<{ analysis: Analysis }>(`/api/v1/ai/analyses/${old}`)).analysis
          if (gone) return
          if (before.status !== 'done') return remember(null)
          if (before.hasPhoto) setPreview(`/api/v1/ai/analyses/${before.id}/photo`)
          setAnalysis(before)
          setItems(itemsOf(before, itemsKept(a.result?.kept), a.result?.removed))
          setRemoved((a.result?.removed ?? []).map((name) => ({ name, label: name })))
          if (a.status === 'pending') setAgain({ id: a.id })
          else applyAgain(a)
          return
        }
        if (a.hasPhoto) setPreview(`/api/v1/ai/analyses/${a.id}/photo`)
        if (a.status === 'pending') setPending(a)
        else if (a.status === 'done' || a.status === 'failed') apply(a)
        else remember(null)
      })
      .catch(() => remember(null))
      .finally(() => {
        if (!gone) setResume(null)
      })
    return () => {
      gone = true
    }
    // applyAgain reads nothing that changes while it waits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [resume])

  const pendingId = pending?.id ?? again?.id
  useEffect(() => {
    if (!pendingId) return
    let gone = false
    const tick = setInterval(() => setNow(Date.now()), 1000)
    const poll = setInterval(async () => {
      try {
        const { analysis: a } = await api<{ analysis: Analysis }>(`/api/v1/ai/analyses/${pendingId}`)
        if (gone || a.status === 'pending') return
        gone = true
        if (again) applyAgain(a)
        else apply(a)
      } catch {
        // offline for a moment: keep waiting
      }
    }, 2500)
    return () => {
      gone = true
      clearInterval(tick)
      clearInterval(poll)
    }
    // applyAgain reads nothing that changes while it waits
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingId])

  /** The photo with what the person said about it. */
  async function upload(blob: Blob, extra: { note?: string; weight?: number | null; ownOnly?: boolean; previous?: string; kept?: unknown[]; removed?: string[] }) {
    const form = new FormData()
    form.append('photo', blob, 'meal.jpg')
    if (extra.note?.trim()) form.append('note', extra.note.trim())
    if (extra.weight) form.append('weight', String(extra.weight))
    if (extra.ownOnly !== undefined) form.append('ownOnly', String(extra.ownOnly))
    if (extra.previous) form.append('previous', extra.previous)
    if (extra.kept?.length) form.append('kept', JSON.stringify(extra.kept))
    if (extra.removed?.length) form.append('removed', JSON.stringify(extra.removed))
    return (await api<{ analysis: Analysis }>('/api/v1/ai/analyze', { form })).analysis
  }

  async function onFile(file: File | undefined) {
    if (!file || sending.current) return
    sending.current = true
    const mine = ++run.current
    setError(null)
    setAnalysis(null)
    setPreview(URL.createObjectURL(file))
    setBusy(true)
    try {
      const blob = await shrink(file)
      photo.current = blob
      setHasBlob(true)
      const a = await upload(blob, { note, weight: weight ? Math.round((imperial ? weight * OZ : weight) * 10) / 10 : null, ownOnly: !!user.settings.aiOwnFoodsOnly })
      // the page was left: nothing to show, and nothing on the address of the next page
      if (mine !== run.current) return
      if (a.status === 'pending') {
        remember(a.id)
        setPending(a)
      } else apply(a)
    } catch (e) {
      setError(e as ApiError)
    } finally {
      if (mine === run.current) sending.current = false
      setBusy(false)
    }
  }

  async function cancel() {
    if (pending) await api(`/api/v1/ai/analyses/${pending.id}`, { method: 'DELETE' }).catch(() => {})
    remember(null)
    setPending(null)
    setPreview(null)
  }

  const working = busy || !!pending || !!resume
  const waited = pending && now ? Math.max(0, Math.round((now - new Date(pending.createdAt).getTime()) / 1000)) : 0

  /** an estimate for the amount in the field: its numbers are for the grams the AI had in mind */
  const estimated = (it: Item): Record<string, number> | null => {
    if (!it.estimate) return null
    const f = it.estimate.grams ? (it.amount ?? 0) / it.estimate.grams : 1
    return Object.fromEntries(Object.entries(it.estimate.nutrients).map(([k, v]) => [k, Math.round(v * f * 100) / 100]))
  }
  const kcal = (it: Item) => {
    if (!it.match) return it.estimate && isReady(it) ? (estimated(it)?.energy ?? null) : null
    if (!it.amount) return null
    try {
      return nutrientsFor({ basisUnit: it.match.basisUnit, nutrients: it.match.nutrients, servings: it.match.servings, defaultServingId: it.match.defaultServingId }, { amount: it.amount, unit: unitFor(it.match) }).nutrients.energy ?? null
    } catch {
      return null
    }
  }
  const isReady = (i: Item) => (i.match ? !!i.amount : !!i.estimate && (!!i.amount || !i.estimate.grams))
  const ready = items.filter(isReady)
  const total = ready.reduce((a, i) => a + (kcal(i) ?? 0), 0)

  async function save() {
    if (!analysis || saving) return
    // saved as it is: another look that is still running is not wanted any more
    stopAgain()
    setSaving(true)
    try {
      const made = await api<Logged>(`/api/v1/ai/analyses/${analysis.id}/confirm`, { body: { date, mealSlot: meal, items: ready.map((i) => (i.match ? { foodId: i.match.id, amount: i.amount!, unit: unitFor(i.match) } : { custom: { name: i.label, nutrients: estimated(i)! } })) } })
      foodChanged()
      undoToast([made], t('common.saved'), t)
      remember(null)
      router.push(date === localISO() ? '/' : `/?date=${date}`)
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setSaving(false)
    }
  }

  async function discard() {
    stopAgain()
    if (analysis) await api(`/api/v1/ai/analyses/${analysis.id}`, { method: 'DELETE' }).catch(() => {})
    remember(null)
    setAnalysis(null)
    setItems([])
    setPreview(null)
    photo.current = null
    setHasBlob(false)
    setNote('')
    setWeight(null)
  }

  const s = status.data
  // the photo is on this page, or kept on the server because the person wants that
  const canLook = !!analysis && (hasBlob || analysis.hasPhoto)
  const manualHref = `/add?date=${date}&meal=${meal}`

  return (
    <>
      <Header title={t('photo.title')} back={{ label: t('common.back'), to: '/' }} />
      <NoteStrip pinned />
      {status.loading && <Skeleton h={120} />}
      {status.error && <ErrorBox error={status.error} onRetry={status.reload} t={t} stale={!!status.data} />}
      {s && !s.enabled && (
        <div className="card">
          <p className="font-semibold mb-1">{t('photo.disabled')}</p>
          <p className="small muted mb-3">{s.canConfigure ? t('photo.setupHint') : t('photo.disabledHint')}</p>
          <div className="grid gap-2">
            {s.canConfigure && <Link className="btn primary" href="/settings/photos#setup"><Icon name="sparkles" /> {t('photo.setup')}</Link>}
            <Link className="btn tinted" href={manualHref}><Icon name="magnifier" /> {t('photo.fallback')}</Link>
          </div>
        </div>
      )}
      {s?.enabled && !analysis && (
        <>
          <p className="muted mb-3 text-[0.9375rem]">{t('photo.intro')}</p>
          <div className="banner info">
            <Icon name="shield" />
            <div>
              {s.thirdParty ? t('photo.thirdParty', { provider: s.provider, model: s.model ?? '' }) : t('photo.local', { provider: s.provider, model: s.model ?? '' })}
              <div className="small muted mt-1">{s.photoRetentionDays ? t('photo.retention.days', { n: s.photoRetentionDays }) : t('photo.retention.none')}</div>
            </div>
          </div>
          {!s.available && <div className="banner"><Icon name="warning" /><span>{t('photo.unavailable')}</span></div>}
          {s.consentRequired ? (
            <div className="card">
              <p className="mb-3">{t('photo.consentNeeded')}</p>
              <Link className="btn tinted" href="/settings/photos">{t('tab.settings')}</Link>
            </div>
          ) : working ? null : (
            <div className="grid gap-2 mb-3">
              <label className="btn primary">
                <Icon name="camera" /> {t('photo.take')}
                <input type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = '' }} disabled={busy || !!pending} />
              </label>
              <label className="btn">
                <Icon name="image" /> {t('photo.choose')}
                <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,image/avif" className="sr-only" onChange={(e) => { void onFile(e.target.files?.[0]); e.target.value = '' }} disabled={busy || !!pending} data-testid="photo-input" />
              </label>
            </div>
          )}
          {!s.consentRequired && !working && (
            <section className="card" aria-label={t('photo.more')}>
              <label className="lbl" htmlFor="p-note">{t('photo.note')}</label>
              <textarea id="p-note" className="field on2 !min-h-[68px]" rows={2} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('photo.note.ph')} />
              <div className="flex items-center gap-3 mt-3">
                <label className="flex-1 min-w-0" htmlFor="p-weight">
                  <span className="block text-[0.9375rem]">{t('photo.weight')}</span>
                  <span className="block small muted">{t('photo.weight.hint')}</span>
                </label>
                <span className="flex items-center gap-2 shrink-0">
                  <NumberInput id="p-weight" className="field on2 !w-24 !py-2" value={weight} onChange={(v) => setWeight(v === null ? null : Math.min(v, imperial ? 350 : 10000))} />
                  <span className="small muted">{imperial ? 'oz' : 'g'}</span>
                </span>
              </div>
              <OwnFoodsSwitch className="flex items-center gap-3 mt-3" />
            </section>
          )}
          {!preview && !working && (
            <section className="sect-b mb-3" aria-label={t('photo.tipsTitle')}>
              {(
                [
                  ['arrowsCycle', 'photo.tip.above'],
                  ['image', 'photo.tip.plate'],
                  ['sun', 'photo.tip.light'],
                  ['list', 'photo.tip.apart'],
                ] as const
              ).map(([icon, key]) => (
                <div key={key} className="lrow !min-h-0 !py-2.5">
                  <span className="lrow-i !w-7 !h-7" style={{ '--tint': 'var(--purple)' } as React.CSSProperties}><Icon name={icon} /></span>
                  <span className="lrow-s !text-[0.875rem] !text-[var(--label)]">{t(key)}</span>
                </div>
              ))}
            </section>
          )}
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" className={'w-full rounded-[var(--r-card)] mb-3 object-cover ' + (working ? 'max-h-48' : 'max-h-72')} />
          )}
          {working && (
            <div className="card" aria-live="polite">
              <div className="flex items-center gap-3">
                <span className="skeleton w-6 h-6 rounded-full shrink-0" />
                <span className="flex-1">{t('photo.analyzing')}</span>
                {waited > 0 && <span className="num muted small">{Math.floor(waited / 60)}:{String(waited % 60).padStart(2, '0')}</span>}
              </div>
              {pending && (
                <>
                  <p className="small muted mt-2">{pending.provider === 'ollama' ? t('photo.slowLocal') : t('photo.slow')}</p>
                  <button className="btn plain sm mt-2 !px-0" onClick={cancel}>{t('common.cancel')}</button>
                </>
              )}
            </div>
          )}
          {error && (
            <div className="banner bad" role="alert">
              <Icon name="warning" />
              <div>
                {errorText(error, t)}
                <div className="mt-1"><Link className="text-acc-ink hit" href={manualHref}>{t('photo.fallback')}</Link></div>
              </div>
            </div>
          )}
        </>
      )}

      {analysis && (
        <>
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview} alt="" className="w-full rounded-[var(--r-card)] mb-3 max-h-56 object-cover" />
          )}
          <div className="banner" role="note"><Icon name="info" /><span>{t('photo.estimateWarning')}</span></div>
          {analysis.result?.scaled && <div className="banner info" role="note"><Icon name="scale" /><span>{t('photo.scaled', { weight: fmt.grams(analysis.result.weight ?? 0) })}</span></div>}
          {!analysis.result?.isFood && <div className="card"><p className="mb-3">{t('photo.notFood')}</p><Link className="btn tinted" href={manualHref}>{t('photo.fallback')}</Link></div>}

          {items.map((it) => (
            <section key={it.key} className="card" aria-label={it.label}>
              <div className="flex items-start gap-2 mb-2">
                <div className="flex-1 min-w-0">
                  <div className="font-semibold capitalize">{it.label}</div>
                  {it.portion && <div className="small muted">{it.portion}</div>}
                </div>
                {it.confidence && <span className={'tag ' + (it.confidence === 'low' ? 'warn' : it.confidence === 'high' ? 'acc' : 'info')}>{t(`photo.confidence.${it.confidence}` as MessageKey)}</span>}
                <button className="iconbtn" onClick={() => { setItems((s) => s.filter((x) => x.key !== it.key)); setRemoved((r) => [...r, { name: it.name, label: it.label }]); takenOff.current.push(it.name) }} aria-label={t('photo.remove')}><Icon name="xmark" /></button>
              </div>
              <div className="lbl">{t('photo.pickMatch')}</div>
              {it.matches.length === 0 && !it.match && !it.estimate && <p className="small miss mb-2">{t(analysis.result?.ownOnly ? 'photo.noOwnMatch' : 'photo.noMatch')}</p>}
              <div className="grid gap-1.5 mb-2" role="radiogroup">
                {(it.match && !it.matches.some((m) => m.id === it.match!.id) ? [it.match, ...it.matches] : it.matches).slice(0, 4).map((m) => (
                  <button key={m.id} role="radio" aria-checked={it.match?.id === m.id} className={'chip text-start !rounded-[10px] ' + (it.match?.id === m.id ? 'on' : '!bg-surface-2')} onClick={() => it.match?.id !== m.id && set(it.key, { match: m, mine: true, amount: m.basisUnit === 'serving' ? 1 : it.match?.basisUnit === 'serving' ? 100 : it.amount })}>
                    {foodName(m, user.locale)} <span className="opacity-70">· {t(`source.${m.source}` as MessageKey)}</span>
                  </button>
                ))}
                {it.estimate ? (
                  <button role="radio" aria-checked={!it.match} className={'chip text-start !rounded-[10px] ' + (!it.match ? 'on' : '!bg-surface-2')} onClick={() => it.match && set(it.key, { match: null, mine: true, amount: it.match.basisUnit === 'serving' ? it.estimate!.grams : it.amount })}>
                    <Icon name="sparkles" /> {t('photo.estimate')} <span className="opacity-70">· {t('photo.estimate.hint')}</span>
                  </button>
                ) : it.matches.length === 0 && !it.match ? (
                  <button className="btn tinted xs !w-auto justify-self-start" disabled={!!estimating} onClick={() => void estimateFor(it)}><Icon name="sparkles" /> {t(estimating === it.key ? 'describe.thinking' : 'photo.estimate.get')}</button>
                ) : null}
                <button className="btn plain xs !justify-start !px-1" onClick={() => setPicker({ key: it.key, query: it.label })}><Icon name="magnifier" /> {t('photo.searchOther')}</button>
              </div>
              {(it.match || it.estimate) && (
                <div className="flex items-center gap-2">
                  {(it.match || it.estimate?.grams) && (
                    <>
                      <NumberInput className="field on2 !py-2" value={it.amount} onChange={(v) => set(it.key, { amount: v, mine: true })} ariaLabel={t('photo.grams')} />
                      <span className="small muted whitespace-nowrap">{it.match?.basisUnit === 'serving' ? t('common.servings') : it.match?.basisUnit === 'ml' ? 'ml' : t('photo.grams')}</span>
                    </>
                  )}
                  <span className="num ms-auto whitespace-nowrap">{kcal(it) !== null ? fmt.energy(kcal(it)!) : '?'}</span>
                </div>
              )}
              {(it.match || it.estimate) && !isReady(it) && <p className="small miss mt-2">{t('photo.noAmount')}</p>}
            </section>
          ))}
          <button className="btn plain mb-3" onClick={() => setPicker({ key: null, query: '' })}><Icon name="plusCircle" /> {t('photo.addItem')}</button>

          {(!!analysis.result?.uncertainties?.length || canLook) && (
            <div className="card">
              {!!analysis.result?.uncertainties?.length && (
                <>
                  <h2>{t('photo.uncertainties')}</h2>
                  <ul className={'list-disc ps-5 text-[0.9375rem] grid gap-1' + (canLook ? ' mb-4' : '')}>{analysis.result.uncertainties.map((u, i) => <li key={i}>{u}</li>)}</ul>
                </>
              )}
              {canLook && (
                <>
                  <label className="lbl" htmlFor="p-again">{t('photo.again')}</label>
                  <textarea id="p-again" className="field on2 !min-h-[68px]" rows={2} maxLength={500} value={correction} disabled={!!again} onChange={(e) => setCorrection(e.target.value)} placeholder={t('photo.again.ph')} />
                  <p className="small muted mt-1 mb-2">{t('photo.again.hint')}</p>
                  <div className="flex items-center gap-2" aria-live="polite">
                    <button className="btn tinted" disabled={!!again || !correction.trim()} onClick={() => void lookAgain()}>
                      <Icon name="arrowsCycle" /> {t(again ? 'photo.again.busy' : 'photo.again.go')}
                    </button>
                    {again && <button className="btn plain !w-auto shrink-0" onClick={stopAgain}>{t('common.cancel')}</button>}
                  </div>
                </>
              )}
            </div>
          )}

          <div className="card">
            <div className="form-grid mb-3">
              <div>
                <label className="lbl" htmlFor="p-meal">{t('food.meal')}</label>
                <select id="p-meal" className="field on2" value={meal} onChange={(e) => setMeal(e.target.value)}>{user.settings.mealSlots.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
              </div>
              <div>
                <label className="lbl" htmlFor="p-date">{t('food.date')}</label>
                <span className="date-field"><DatePill value={date} onChange={setDate} label={t('food.date')} max={localISO()} format={(d) => relDay(d, t, fmt.date)} /></span>
              </div>
            </div>
            <div className="flex justify-between mb-3"><span className="muted">{t('nutrient.energy')} · {t('food.estimated')}</span><span className="num font-semibold">{fmt.energy(total)}</span></div>
            <button className="btn primary mb-2" onClick={save} disabled={saving || ready.length === 0}>{t('photo.saveAll', { n: ready.length })}</button>
            <button className="btn" onClick={discard}>{t('photo.discard')}</button>
          </div>
        </>
      )}

      <FoodPicker
        open={!!picker}
        initialQuery={picker?.query}
        onClose={() => setPicker(null)}
        onPick={(f) => {
          const m: Match = { id: f.id, name: f.name, names: f.names, brand: f.brand, source: f.source, basisUnit: f.basisUnit, nutrients: f.nutrients, servings: f.servings, defaultServingId: f.defaultServingId }
          setItems((s) =>
            picker?.key
              ? s.map((x) => (x.key === picker.key ? { ...x, match: m, mine: true, amount: m.basisUnit === 'serving' ? 1 : x.match?.basisUnit === 'serving' ? 100 : x.amount } : x))
              : [...s, { key: uuid(), name: f.name, label: foodName(f, user.locale), matches: [], match: m, estimate: null, mine: true, amount: m.basisUnit === 'serving' ? 1 : 100 }],
          )
          setPicker(null)
        }}
      />
    </>
  )
}
