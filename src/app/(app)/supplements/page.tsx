'use client'
import { doseText, intakesChanged as refresh, takeDoses } from '@/components/doses'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { weekOrder, weekStartOf } from '@/lib/week'
import { useApp } from '@/components/AppProvider'
import { SwipeRow } from '@/components/SwipeRow'
import Icon from '@/components/Icon'
import { ScanBox } from '@/components/ScanBox'
import { SupplementLabel } from '@/components/SupplementParts'
import { DatePill, Empty, ErrorBox, Header, Sheet, Skeleton, Stepper, Switch, toast, errorText, Tip } from '@/components/ui'
import { nativeRemindersAvailable, syncNativeReminders } from '@/lib/client/nativeReminders'
import { api, ApiError, invalidate, useApi } from '@/lib/client/api'
import { forgetDrafts, formBorn, offerBack, unsavedText } from '@/lib/client/unsaved'
import { normalizeBarcode, type BarcodeFormat } from '@/lib/barcode'
import { addDays, dayOf, localISO, relDay } from '@/lib/client/format'
import { repeatIntakePayload } from '@/lib/client/supplements'
import type { Intake, StackItem, Supplement } from '@/lib/client/types'
import type { MessageKey } from '@/i18n'

export default function SupplementsPage() {
  const { t, fmt, user } = useApp()
  const params = useSearchParams()
  const router = useRouter()
  const date = params.get('date') ?? localISO()
  const stack = useApi<{ items: StackItem[] }>(`/api/v1/stack?date=${date}`)
  const history = useApi<{ items: Intake[] }>(`/api/v1/intakes?from=${addDays(date, -13)}&to=${date}`)
  const [finding, setFinding] = useState(false)
  const [fixing, setFixing] = useState<Intake | null>(null)
  const [open, setOpen] = useState<{ supplement: Supplement; item: StackItem | null; mode: 'log' | 'manage' } | null>(null)
  const [findMode, setFindMode] = useState<'log' | 'manage'>('manage')
  const productParam = params.get('product')
  const [picking, setPicking] = useState(params.get('log') === '1' && !productParam)
  const repeatingRef = useRef<Set<string>>(new Set())
  const [repeatingIds, setRepeatingIds] = useState<Set<string>>(() => new Set())
  // the iPhone app schedules dose reminders on the phone (no web push in a web view): rebuilt
  // from the stack every time it loads, so a changed schedule is what the phone has
  const remindersOn = !!user.settings.supplementReminders
  useEffect(() => {
    if (stack.data && nativeRemindersAvailable()) void syncNativeReminders(stack.data.items, t('tab.supplements'), remindersOn)
  }, [stack.data, remindersOn, t])

  // opened by its address (just made, scanned): as the one in the stack if it is there, or its plan would be written over
  const opened = useRef<string | null>(null)
  const stackItems = stack.data?.items
  const stackKnown = !!stackItems || !!stack.error
  useEffect(() => {
    if (!productParam) opened.current = null
    if (!productParam || !stackKnown || opened.current === productParam) return
    let live = true
    api<{ supplement: Supplement }>(`/api/v1/supplements/${productParam}`)
      .then((r) => {
        if (!live) return
        opened.current = productParam
        setOpen({ supplement: r.supplement, item: stackItems?.find((i) => i.supplementId === r.supplement.id) ?? null, mode: 'manage' })
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [productParam, stackKnown, stackItems])

  const take = (i: StackItem, time: string | null, servings: number) => takeDoses([{ supplementId: i.supplementId, servings, date, scheduledTime: time }], t)
  async function removeFromStack(i: StackItem) {
    forgetDrafts(planId(i.supplementId))
    try {
      await api(`/api/v1/stack/${i.id}`, { method: 'DELETE' })
      toast(t('supp.removed', { name: i.supplement.name }), false, {
        label: t('common.undo'),
        run: () =>
          void api('/api/v1/stack', { body: { supplementId: i.supplementId, schedule: i.schedule, countsTowardTotals: i.countsTowardTotals, favourite: i.favourite, notes: i.notes } })
            .then(refresh)
            .catch((e) => toast(errorText(e, t), true)),
      })
      refresh()
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  async function removeIntake(h: Intake) {
    try {
      await api(`/api/v1/intakes/${h.id}`, { method: 'DELETE' })
      // a product that is gone by now cannot be logged again, so no Undo is offered for it
      toast(t('common.deleted'), false, h.supplementId ? {
        label: t('common.undo'),
        run: () =>
          void api('/api/v1/intakes', { body: { supplementId: h.supplementId, servings: h.servings, date: h.date, takenAt: h.takenAt, scheduledTime: h.scheduledTime ?? undefined, countsTowardTotals: h.countsTowardTotals, notes: h.notes } })
            .then(refresh)
            .catch((e) => toast(errorText(e, t), true)),
      } : undefined)
      refresh()
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  async function repeatIntake(h: Intake) {
    const payload = repeatIntakePayload(h, date, items)
    if (!payload || repeatingRef.current.has(h.id)) return
    repeatingRef.current.add(h.id)
    setRepeatingIds(new Set(repeatingRef.current))
    try {
      const r = await api<{ intake?: Intake; queued?: boolean }>('/api/v1/intakes', {
        body: payload,
        hint: { name: h.snapshot.name },
      })
      if (r.intake) {
        const added = r.intake
        history.setData((prev) => ({ items: [added, ...(prev?.items.filter((x) => x.id !== added.id) ?? [])] }))
      }
      refresh()
      toast(
        r.queued ? t('sync.pending') : t('supp.taken'),
        false,
        r.intake?.id
          ? {
              label: t('common.undo'),
              run: () =>
                void api(`/api/v1/intakes/${r.intake!.id}`, { method: 'DELETE' })
                  .then(refresh)
                  .catch((e) => toast(errorText(e, t), true)),
            }
          : undefined,
      )
    } catch (e) {
      toast((e as ApiError).code === 'already_taken' ? t('supp.alreadyTaken') : errorText(e, t), true)
    } finally {
      repeatingRef.current.delete(h.id)
      setRepeatingIds(new Set(repeatingRef.current))
    }
  }
  // caught up on another day: the planned time, not the moment of the tap
  // for the time field: always 24 hours, whatever the language shows
  const takenTime24 = (h: Intake) => (dayOf(new Date(h.takenAt)) === h.date ? new Date(h.takenAt).toTimeString().slice(0, 5) : (h.scheduledTime ?? ''))
  const takenTime = (h: Intake) => (dayOf(new Date(h.takenAt)) === h.date ? fmt.time(h.takenAt) : (h.scheduledTime ?? ''))
  const items = stack.data?.items ?? []
  const due = items.filter((i) => i.today.doses.length)
  const openItem = (i: StackItem, mode: 'log' | 'manage' = 'manage') => setOpen({ supplement: i.supplement, item: i, mode })

  return (
    <>
      <Header
        title={t('supp.title')}
        sub={date === localISO() ? undefined : fmt.date(date)}
        right={<button data-tour="supp-add" className="iconbtn !bg-acc-soft !text-acc-ink" onClick={() => { setFindMode('manage'); setFinding(true) }} aria-label={t('supp.find')}><Icon name="plus" /></button>}
      />
      {stack.error && <ErrorBox error={stack.error} onRetry={stack.reload} t={t} stale={!!stack.data} />}

      {due.length > 0 && (
        <>
          <div className="sec-t"><span>{t(date === localISO() ? 'supp.due' : 'supp.dueOther')}</span></div>
          <section className="sect-b mb-3">
            {due
              .flatMap((i) => i.today.doses.map((d) => ({ i, d })))
              .sort((a, b) => a.d.time.localeCompare(b.d.time))
              .map(({ i, d }) => (
                <div key={i.id + d.time} className="lrow">
                  <span className="lrow-m">
                    <span className="lrow-t clamp2">{i.supplement.name}</span>
                    <span className="lrow-s">{d.time} · {doseText(d.servings, i.supplement.servingQuantity, i.supplement.servingUnit, t, fmt.num)}</span>
                  </span>
                  {d.taken ? <span className="tag acc"><Icon name="check" /> {t('supp.taken')}</span> : <button className="btn tinted xs" onClick={() => take(i, d.time, d.servings)}>{t('supp.take')}</button>}
                </div>
              ))}
          </section>
        </>
      )}

      <div className="sec-t"><span>{t('supp.stack')}</span><button className="text-acc-ink hit" onClick={() => setPicking(true)}>{t('supp.logIntake')}</button></div>
      {stack.loading && <Skeleton h={60} />}
      {stack.data && !items.length && (
        <Empty icon="pill" title={t('supp.stackEmpty')} action={<button className="btn tinted sm" onClick={() => { setFindMode('manage'); setFinding(true) }}>{t('supp.find')}</button>}>
          {t('supp.stackEmptyHint')}
        </Empty>
      )}
      {items.length > 0 && <Tip id="swipe-supp" icon="pill">{t('tip.swipeSupp')}</Tip>}
      {items.length > 0 && (
        <section className="sect-b mb-3" data-tour="supp-stack">
          {items.map((i, idx) => (
            <SwipeRow key={i.id} peek={idx === 0 ? 'supp' : undefined} onCopy={() => take(i, i.today.doses.find((d) => !d.taken)?.time ?? null, i.schedule?.servings ?? 1)} copyIcon="check" copyLabel={t('supp.take')} onDelete={() => removeFromStack(i)} deleteIcon="minus" deleteLabel={t('supp.removeShort')}>
            <button className="lrow tap" onClick={() => openItem(i)}>
              <span className="lrow-i" style={{ '--tint': CAT_TINT[i.supplement.category] ?? 'var(--green)' } as React.CSSProperties}><Icon name="pill" /></span>
              <span className="lrow-m">
                <span className="lrow-t flex items-center gap-1.5 min-w-0">{i.favourite && <Icon name="starFill" className="text-acc-ink flex-none text-[0.875rem]" label={t('supp.favourite')} />}<span className="truncate">{i.supplement.name}</span></span>
                <span className="lrow-s truncate">
                  {[i.supplement.brand, t(`supp.cat.${i.supplement.category}` as MessageKey), i.schedule?.times.join(', ')].filter(Boolean).join(' · ')}
                  {!i.active && ' · off'}
                </span>
              </span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
            </SwipeRow>
          ))}
        </section>
      )}

      {items.some((i) => i.schedule?.times.length) && <ReminderRow />}

      {/* nothing in the stack and nothing taken: one empty state is enough */}
      {(items.length > 0 || !!history.data?.items.length) && <div className="sec-t"><span>{t('supp.history')}</span><span>{fmt.date(addDays(date, -13), { day: 'numeric', month: 'short' })} – {fmt.date(date, { day: 'numeric', month: 'short' })}</span></div>}
      {items.length > 0 && history.data && !history.data.items.length && <p className="small muted px-1">{t('supp.noHistory')}</p>}
      {history.data && history.data.items.length > 0 && (
        <section className="sect-b mb-3">
          {history.data.items.slice(0, 40).map((h) => {
            const canRepeat = !!h.supplementId
            const busy = repeatingIds.has(h.id)
            return (
              <SwipeRow
                key={h.id}
                onCopy={canRepeat ? () => void repeatIntake(h) : undefined}
                copyIcon="repeat"
                copyLabel={t('supp.repeatShort')}
                onDelete={() => removeIntake(h)}
                deleteLabel={t('common.delete')}
              >
                <div className="lrow-quick">
                  <button type="button" className="lrow tap" onClick={() => setFixing(h)}>
                  <span className="lrow-m">
                    <span className="lrow-t clamp2">{h.snapshot.name}</span>
                    <span className="lrow-s">{[`${fmt.date(h.date)} ${takenTime(h)}`.trim(), doseText(h.servings, h.snapshot.servingQuantity, h.snapshot.servingUnit, t, fmt.num)].join(' · ')}{!h.countsTowardTotals ? ` · ${t('supp.notCounted')}` : ''}</span>
                  </span>
                  </button>
                  <span className="flex items-center gap-2 pe-3">
                  {canRepeat && (
                    <button
                      type="button"
                      className="iconbtn !bg-acc-soft !text-acc-ink"
                      aria-label={t('supp.repeat')}
                      title={t('supp.repeat')}
                      aria-busy={busy || undefined}
                      disabled={busy}
                      onClick={() => void repeatIntake(h)}
                    >
                      <Icon name="repeat" />
                    </button>
                  )}
                  <button type="button" className="iconbtn" aria-label={t('common.delete')} onClick={() => removeIntake(h)}><Icon name="trash" /></button>
                  </span>
                </div>
              </SwipeRow>
            )
          })}
        </section>
      )}

      {fixing && <FixSheet key={fixing.id} intake={fixing} time={takenTime24(fixing)} onClose={() => setFixing(null)} />}
      <FindSheet open={finding} onClose={() => setFinding(false)} onOpen={(s) => { setFinding(false); setOpen({ supplement: s, item: items.find((i) => i.supplementId === s.id) ?? null, mode: findMode }) }} />
      <ProductSheet key={(open?.supplement.id ?? 'none') + (open?.mode ?? '')} data={open} date={date} onClose={() => { setOpen(null); if (productParam) router.replace('/supplements') }} onChanged={refresh} />
      <Sheet open={picking} onClose={() => setPicking(false)} title={t('supp.logIntake')}>
        {items.length > 0 && (
          <section className="sect-b mb-3">
            {items.map((i) => (
              <div key={i.id} className="lrow-quick">
                <button className="lrow tap" onClick={() => { setPicking(false); openItem(i, 'log') }}>
                  <span className="lrow-i" style={{ '--tint': CAT_TINT[i.supplement.category] ?? 'var(--green)' } as React.CSSProperties}><Icon name="pill" /></span>
                  <span className="lrow-m"><span className="lrow-t clamp2">{i.supplement.name}</span><span className="lrow-s truncate">{doseText(i.schedule?.servings ?? 1, i.supplement.servingQuantity, i.supplement.servingUnit, t, fmt.num)}</span></span>
                </button>
                {/* one tap: the usual servings, counted as the next open dose; the row opens the details */}
                <span className="grid place-items-center pe-3">
                  <button className="btn tinted xs" onClick={() => { setPicking(false); void take(i, i.today.doses.find((d) => !d.taken)?.time ?? null, i.schedule?.servings ?? 1) }}>{t('supp.take')}</button>
                </span>
              </div>
            ))}
          </section>
        )}
        {!items.length && <p className="small muted mb-3">{t('supp.stackEmptyHint')}</p>}
        <button className="btn tinted" onClick={() => { setPicking(false); setFindMode('log'); setFinding(true) }}><Icon name="magnifier" /> {t('supp.logOther')}</button>
      </Sheet>
    </>
  )
}

/** The dose reminder moved to Settings, Notifications (2026-11-17); this row says whether it is on and leads there. */
function ReminderRow() {
  const { t, user } = useApp()
  return (
    <section className="sect-b mb-3">
      <Link className="lrow tap" href="/settings/notifications">
        <span className="lrow-i" style={{ '--tint': 'var(--orange)' } as React.CSSProperties}><Icon name="bell" /></span>
        <span className="lrow-m"><span className="lrow-t">{t('supp.remind')}</span><span className="lrow-s">{t('supp.remindSub')}</span></span>
        <span className="lrow-v">{user.settings.supplementReminders ? t('settings.on') : t('settings.off')}</span>
        <span className="lrow-c"><Icon name="chevronRight" /></span>
      </Link>
    </section>
  )
}

function FindSheet({ open, onClose, onOpen }: { open: boolean; onClose: () => void; onOpen: (s: Supplement) => void }) {
  const { t } = useApp()
  const [q, setQ] = useState('')
  const [dq, setDq] = useState('')
  const [dsld, setDsld] = useState<{ id: string; brand: string; name: string; offMarket: boolean }[] | null>(null)
  const [dsldBusy, setDsldBusy] = useState(false)
  const [dsldErr, setDsldErr] = useState<ApiError | null>(null)
  const [scanning, setScanning] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const router = useRouter()
  const busy = useRef(false)
  // a known code opens the product, an unknown one the label form with the code filled in (#124)
  async function lookup(raw: string, format?: BarcodeFormat) {
    if (busy.current) return
    const code = normalizeBarcode(raw, format)?.canonical
    if (!code) return setNote(t('scan.invalid'))
    busy.current = true
    setNote(t('scan.searching', { code }))
    try {
      const res = await api<{ supplement: Supplement }>(`/api/v1/supplements/barcode/${code}`)
      setNote(null)
      setScanning(false)
      onOpen(res.supplement)
    } catch (e) {
      if ((e as ApiError).status === 404) {
        toast(t('supp.scanNew'))
        router.push(`/supplements/new?barcode=${code}`)
      } else setNote(errorText(e, t))
    } finally {
      busy.current = false
    }
  }
  useEffect(() => {
    const id = setTimeout(() => setDq(q.trim()), 250)
    return () => clearTimeout(id)
  }, [q])
  const r = useApi<{ items: Supplement[] }>(open ? `/api/v1/supplements?q=${encodeURIComponent(dq)}&pageSize=20` : null)
  async function searchDsld() {
    setDsldBusy(true)
    setDsldErr(null)
    try {
      setDsld((await api<{ items: { id: string; brand: string; name: string; offMarket: boolean }[] }>(`/api/v1/supplements/dsld?q=${encodeURIComponent(dq)}`)).items)
    } catch (e) {
      setDsldErr(e as ApiError)
    } finally {
      setDsldBusy(false)
    }
  }
  async function importLabel(id: string) {
    try {
      const res = await api<{ supplement: Supplement }>(`/api/v1/supplements/dsld/${id}`, { method: 'POST' })
      invalidate('/api/v1/supplements')
      onOpen(res.supplement)
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  return (
    <Sheet open={open} onClose={onClose} title={t('supp.find')} full>
      <div className="flex gap-2 mb-3">
        <input className="field on2 flex-1" type="search" enterKeyHint="search" autoFocus value={q} onChange={(e) => { setQ(e.target.value); setDsld(null) }} placeholder={t('supp.searchPlaceholder')} aria-label={t('supp.searchPlaceholder')} />
        <button type="button" className={'iconbtn self-center' + (scanning ? ' on' : '')} aria-pressed={scanning} aria-label={t('scan.title')} onClick={() => { setScanning((s) => !s); setNote(null) }}>
          <Icon name="barcode" />
        </button>
      </div>
      {open && scanning && <ScanBox onCode={(c, f) => void lookup(c, f)} note={note} />}
      <section className="sect-b mb-3">
        <Link href={`/supplements/new${q.trim() ? `?name=${encodeURIComponent(q.trim())}` : ''}`} className="lrow tap acc">
          <span className="lrow-i"><Icon name="plus" /></span>
          <span className="lrow-m"><span className="lrow-t">{t('supp.addOwn')}</span><span className="lrow-s">{t('supp.addOwnHint')}</span></span>
        </Link>
      </section>
      {r.data && r.data.items.length > 0 && (
        <section className="sect-b mb-3">
          {r.data.items.map((s) => (
            <button key={s.id} className="lrow tap" onClick={() => onOpen(s)}>
              <span className="lrow-m"><span className="lrow-t clamp2">{s.name}</span><span className="lrow-s truncate">{[s.brand, t(`supp.cat.${s.category}` as MessageKey), t(`source.${s.source}` as MessageKey)].filter(Boolean).join(' · ')}</span></span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
          ))}
        </section>
      )}
      {dq.length >= 2 && (
        <button className="btn mb-3" onClick={searchDsld} disabled={dsldBusy}><Icon name="globe" /> {dsldBusy ? t('common.loading') : t('supp.searchDsld')}</button>
      )}
      {dsldErr && <ErrorBox error={dsldErr} t={t} />}
      {dsld && (
        <section className="sect-b mb-3">
          {dsld.length === 0 && <div className="lrow muted">{t('add.noResults')}</div>}
          {dsld.map((d) => (
            <div key={d.id} className="lrow">
              <span className="lrow-m"><span className="lrow-t clamp2">{d.name}</span><span className="lrow-s truncate">{d.brand}{d.offMarket ? ` · ${t('supp.offMarket')}` : ''}</span></span>
              <button className="btn tinted xs" onClick={() => importLabel(d.id)}>{t('supp.import')}</button>
            </div>
          ))}
        </section>
      )}
    </Sheet>
  )
}

const CAT_TINT: Record<string, string> = {
  creatine: 'var(--blue)',
  protein: 'var(--orange)',
  preworkout: 'var(--red)',
  electrolyte: 'var(--teal)',
  vitamin: 'var(--yellow)',
  mineral: 'var(--indigo)',
  multivitamin: 'var(--purple)',
  omega3: 'var(--teal)',
}

/** Correct a dose that is logged: how many, which day, what time. */
function FixSheet({ intake: h, time: was, onClose }: { intake: Intake; time: string; onClose: () => void }) {
  const { t, fmt } = useApp()
  const [servings, setServings] = useState<number | null>(h.servings)
  const [date, setDate] = useState(h.date)
  const [time, setTime] = useState(was)
  const [busy, setBusy] = useState(false)
  async function save() {
    setBusy(true)
    let at: Date | null = null
    if (time && (time !== was || date !== h.date)) {
      at = new Date(`${date}T${time}`)
      // one in the morning still belongs to the day before, for a day that starts later
      if (dayOf(at) !== date) at.setDate(at.getDate() + 1)
    }
    try {
      await api(`/api/v1/intakes/${h.id}`, { method: 'PATCH', body: { servings, date, ...(at ? { takenAt: at.toISOString() } : {}) } })
      refresh()
      toast(t('common.saved'))
      onClose()
    } catch (e) {
      toast((e as ApiError).code === 'already_taken' ? t('supp.alreadyTaken') : errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  }
  const s = h.snapshot
  return (
    <Sheet open onClose={onClose} title={s.name}>
      <div className="sect-b mb-4">
        <div className="lrow !flex-wrap gap-y-2">
          <span className="lrow-m !flex-[1_1_8rem]"><span className="lrow-t">{t('food.amount')}</span><span className="lrow-s">{servings ? doseText(servings, s.servingQuantity, s.servingUnit, t, fmt.num) : '–'}</span></span>
          <div style={{ width: 150 }}><Stepper value={servings} onChange={setServings} step={1} min={0.5} max={50} ariaLabel={t('food.amount')} /></div>
        </div>
        <div className="lrow">
          <span className="lrow-m"><span className="lrow-t">{t('common.date')}</span></span>
          <DatePill value={date} onChange={setDate} label={t('common.date')} max={localISO()} format={(d) => relDay(d, t, fmt.date)} />
        </div>
        <div className="lrow !flex-wrap gap-y-2">
          <span className="lrow-m !flex-[1_1_7rem]"><span className="lrow-t">{t('supp.takenAt')}</span></span>
          <input type="time" className="field on2 !py-1 !w-[9.75rem]" value={time} onChange={(e) => setTime(e.target.value)} aria-label={t('supp.takenAt')} />
        </div>
      </div>
      <button className="btn primary" disabled={busy || !servings || servings > 50} onClick={() => void save()}>{t('common.save')}</button>
    </Sheet>
  )
}

/** What an unsaved change to a plan is offered back under. */
const planId = (supplementId: string) => 'plan:' + supplementId

function ProductSheet({ data, date, onClose, onChanged }: { data: { supplement: Supplement; item: StackItem | null; mode: 'log' | 'manage' } | null; date: string; onClose: () => void; onChanged: () => void }) {
  const { t, user } = useApp()
  const item = data?.item ?? null
  const [servings, setServings] = useState<number | null>(item?.schedule?.servings ?? 1)
  const [times, setTimes] = useState<string[]>(item?.schedule?.times ?? [])
  const [days, setDays] = useState<number[]>(item?.schedule?.days ?? [])
  const [newTime, setNewTime] = useState('08:00')
  // a time that was typed counts, also without a tap on the small +
  const [typed, setTyped] = useState(false)
  const [counts, setCounts] = useState(item?.countsTowardTotals ?? true)
  const [fav, setFav] = useState(item?.favourite ?? false)
  const [busy, setBusy] = useState(false)
  // a save that took long must not close the next product; one that fails after closing offers itself again
  const here = useRef(false)
  const born = useRef(0)
  useEffect(() => {
    here.current = true
    born.current ||= formBorn()
    return () => void (here.current = false)
  }, [])
  if (!data) return null
  const s = data.supplement
  const logMode = data.mode === 'log'
  const dayNames = t('weekday.short').split(',')

  async function saveStack(leave = true) {
    setBusy(true)
    // an emptied field is no wish for one
    const amount = servings ?? item?.schedule?.servings ?? 1
    // two capsules stay two capsules, with or without a time (#124)
    const all = typed && newTime && !times.includes(newTime) ? [...times, newTime] : times
    const schedule = all.length || amount !== 1 ? { times: [...all].sort(), days, servings: amount } : null
    try {
      if (item) await api(`/api/v1/stack/${item.id}`, { method: 'PATCH', body: { schedule, countsTowardTotals: counts, favourite: fav } })
      else await api('/api/v1/stack', { body: { supplementId: s.id, schedule, countsTowardTotals: counts, favourite: fav } })
      forgetDrafts(planId(s.id), born.current)
      onChanged()
      toast(t('common.saved'))
      if (leave && here.current) onClose()
    } catch (e) {
      toast(errorText(e, t), true)
      if (!here.current) offerPlan()
    } finally {
      setBusy(false)
    }
  }
  const offerPlan = () => offerBack({ id: planId(s.id), owner: planId, born: born.current }, unsavedText(s.name, t('recipe.notSaved')), t('common.save'), () => void saveStack(false))
  // closed with a change to the plan that is not saved: one tap on the message still saves it.
  // When logging, the number is for this one dose and no change to the plan.
  function close() {
    const plan = (x: { times: string[]; days: number[]; servings: number }) => JSON.stringify([[...x.times].sort(), [...x.days].sort(), x.servings])
    const now = { times: typed && newTime ? [...new Set([...times, newTime])] : times, days, servings: servings ?? item?.schedule?.servings ?? 1 }
    const changed = item && !logMode && !busy && (counts !== item.countsTowardTotals || fav !== item.favourite || plan(now) !== plan({ times: [], days: [], servings: 1, ...item.schedule }))
    onClose()
    if (changed) offerPlan()
  }
  async function logNow() {
    if (!servings) return
    // counts as the next scheduled dose of the day that is still open
    const next = item?.today.doses.find((d) => !d.taken)?.time ?? null
    if (await takeDoses([{ supplementId: s.id, servings, date, countsTowardTotals: counts, scheduledTime: next }], t) && here.current) onClose()
  }
  async function remove() {
    if (!item) return
    await api(`/api/v1/stack/${item.id}`, { method: 'DELETE' })
    forgetDrafts(planId(s.id))
    onChanged()
    onClose()
  }

  // logging is the main thing; the schedule and the label fold away (open when managing the stack).
  // For one that is not in the stack yet, putting it there comes first.
  const label = (
    <details className="fold" open={!logMode}>
      <summary>{t('supp.label')}</summary>
      <div className="card !bg-surface mt-2"><SupplementLabel s={s} /></div>
      {s.ownerId && s.source === 'user' && (
        <Link className="btn plain mt-2" href={`/supplements/new?edit=${s.id}`}><Icon name="pencil" /> {t('supp.editOwn')}</Link>
      )}
    </details>
  )
  // opened to put it on the stack: that is the button to press
  const stacking = !item && !logMode
  return (
    <Sheet open onClose={close} title={s.name}>
      <div className="small muted mb-3">{[s.brand, t(`supp.cat.${s.category}` as MessageKey), t(`supp.form.${s.form}` as MessageKey)].filter(Boolean).join(' · ')}</div>

      <div className="card !bg-surface">
        <div className="flex items-center justify-between gap-3 mb-3">
          <div>
            <div className="text-[0.9375rem]">{t('supp.servingsPerDose')}</div>
            <div className="small muted">{servings ? doseText(servings, s.servingQuantity, s.servingUnit, t, fmtNum) : '–'}</div>
          </div>
          <div style={{ width: 150 }}><Stepper value={servings} onChange={setServings} step={1} min={0.5} max={50} ariaLabel={t('supp.servingsPerDose')} /></div>
        </div>
        <button className={'btn ' + (stacking ? 'tinted' : 'primary')} onClick={logNow} disabled={!servings}><Icon name="check" /> {t('supp.logIntake')}</button>
      </div>

      {item && label}
      <details className="fold" open={!logMode}>
        <summary>{item ? t('supp.planSection') : t('supp.addToStack')}</summary>
        <div className="card !bg-surface mt-2">
          <div className="lbl">{t('supp.times')}</div>
          <div className="flex flex-wrap gap-2 mb-3">
            {times.map((tm) => (
              <button key={tm} className="chip on inline-flex items-center gap-1" onClick={() => setTimes((x) => x.filter((y) => y !== tm))} aria-label={`${tm} ×`}>{tm} <Icon name="xmark" /></button>
            ))}
            <span className="inline-flex gap-1">
              <input type="time" className="field on2 !py-1 !w-[9.75rem]" value={newTime} onChange={(e) => { setNewTime(e.target.value); setTyped(true) }} aria-label={t('supp.times')} />
              <button className="iconbtn" onClick={() => { if (newTime && !times.includes(newTime)) setTimes((x) => [...x, newTime]); setTyped(false) }} aria-label={t('common.add')}><Icon name="plus" /></button>
            </span>
          </div>
          <div className="lbl">{t('supp.days')}</div>
          <div className="flex flex-wrap gap-1.5 mb-3">
            <button className={'chip' + (days.length === 0 ? ' on' : '')} onClick={() => setDays([])}>{t('supp.everyDay')}</button>
            {weekOrder(weekStartOf(user.settings)).map((d) => (
              <button key={d} className={'chip' + (days.includes(d) ? ' on' : '')} aria-pressed={days.includes(d)} onClick={() => setDays((x) => (x.includes(d) ? x.filter((y) => y !== d) : [...x, d]))}>{dayNames[d]}</button>
            ))}
          </div>
          <div className="flex items-center justify-between gap-3 py-2">
            <div><div className="text-[0.9375rem]">{t('supp.counts')}</div><div className="small muted">{t('supp.countsHint')}</div></div>
            <Switch checked={counts} onChange={setCounts} label={t('supp.counts')} />
          </div>
          <div className="flex items-center justify-between gap-3 py-2">
            <div className="text-[0.9375rem]">{t('supp.favourite')}</div>
            <Switch checked={fav} onChange={setFav} label={t('supp.favourite')} />
          </div>
          <button className={'btn mt-2 ' + (stacking ? 'primary' : 'tinted')} data-tour="supp-save" onClick={() => void saveStack()} disabled={busy || servings === null}>{item ? t('common.save') : t('supp.addToStack')}</button>
          {item && <button className="btn danger mt-2" onClick={remove}>{t('supp.remove')}</button>}
        </div>
      </details>
      {!item && label}
    </Sheet>
  )
}

const fmtNum = (v: number) => String(Math.round(v * 100) / 100)
