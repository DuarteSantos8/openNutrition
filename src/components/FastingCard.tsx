'use client'
// The fasting timer: start (now, since the last meal, any time), see how long, end. On Today and on /fasting.
// A push says when the goal is reached. The fasts live in /api/v1/fasts; the rules are in lib/fasting.ts.
import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { useApp } from './AppProvider'
import { FastSheet, fastError, fastsPath, useFastTime, type FastSheetMode } from './FastSheet'
import Icon from './Icon'
import { Bar, toast } from './ui'
import { api, invalidate, useApi } from '@/lib/client/api'
import { PENDING } from '@/lib/client/outbox'
import { AUTO_MIN_H, clock, hoursBetween, HOUR, type Fast, type FastsAnswer } from '@/lib/fasting'

export function FastingCard({ page }: { page?: boolean }) {
  const { t, fmt, user } = useApp()
  const conf = user.settings.fasting
  const at = useFastTime()
  const data = useApi<FastsAnswer>(conf?.enabled || page ? fastsPath() : null)
  const [now, setNow] = useState(() => Date.now())
  const [sheet, setSheet] = useState<FastSheetMode | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(id)
  }, [])

  const d = data.data
  const running = d?.running ?? null
  const sinceMeal = d?.lastMealAt ? hoursBetween(d.lastMealAt, now) : null
  // automatic: the eight hours are over while this is on screen, so ask once for the fast it is now
  const asked = useRef<string | null>(null)
  const { reload } = data
  useEffect(() => {
    if (!conf?.auto || running || !d?.lastMealAt || sinceMeal === null || sinceMeal < AUTO_MIN_H || asked.current === d.lastMealAt) return
    asked.current = d.lastMealAt
    void reload()
  }, [conf?.auto, running, d?.lastMealAt, sinceMeal, reload])

  if (!conf?.enabled || !d) return null

  async function start(startedAt?: string) {
    if (busy) return
    setBusy(true)
    try {
      await api('/api/v1/fasts', { hint: { name: t('fast.title') }, body: { goalHours: conf!.goalHours, ...(startedAt ? { startedAt } : {}) } })
      invalidate('/api/v1/fasts')
      setNow(Date.now())
    } catch (e) {
      toast(fastError(e, t), true)
    }
    setBusy(false)
  }
  async function end(f: Fast, endedAt?: string) {
    if (busy) return
    setBusy(true)
    try {
      const r = await api<{ fast?: Fast | null; queued?: boolean }>(fastsPath('/end'), { hint: { name: t('fast.title') }, body: { ...(f.id.startsWith(PENDING) ? {} : { id: f.id }), ...(endedAt ? { endedAt } : {}) } })
      invalidate('/api/v1/fasts')
      const done = r.fast
      const h = clock(hoursBetween(f.startedAt, done?.endedAt ?? endedAt ?? Date.now()))
      toast(
        t('fast.ended', { h }),
        false,
        done
          ? {
              label: t('common.undo'),
              run: () =>
                void api(fastsPath('/' + done.id), { method: 'PATCH', body: { endedAt: null } })
                  .then(() => invalidate('/api/v1/fasts'))
                  .catch((e) => toast(fastError(e, t), true)),
            }
          : undefined,
      )
    } catch (e) {
      toast(fastError(e, t), true)
    }
    setBusy(false)
  }

  const hours = running ? Math.max(0, hoursBetween(running.startedAt, now)) : 0
  const goal = running?.goalHours ?? null
  const last = d.items[0]
  const saved = running && !running.id.startsWith(PENDING)
  return (
    <section className="card" aria-labelledby="fast-h">
      <div className="row-between">
        <h2 id="fast-h" className="h-ic !m-0"><Icon name="moon" />{t('fast.title')}</h2>
        {!page && <Link href="/fasting" className="btn plain xs">{t('fast.history')}<Icon name="chevronRight" /></Link>}
        {page && saved && <button type="button" className="btn plain xs" onClick={() => setSheet({ kind: 'edit', fast: running })}><Icon name="pencil" />{t('common.edit')}</button>}
      </div>
      {running ? (
        <>
          <div className="flex items-baseline gap-2 mt-2">
            <span className="ov-big num">{clock(hours)}</span>
            <span className="muted">{goal !== null ? t('fast.of', { h: fmt.num(goal, 1) }) : t('fast.noGoal')}</span>
          </div>
          {goal !== null && <div className="mt-2"><Bar value={Math.min(hours, goal)} max={goal} color="var(--indigo)" label={t('fast.title')} /></div>}
          <p className="small muted mt-1">
            {t('fast.since', { time: at(running.startedAt) })} {goal === null ? '' : hours >= goal ? t('fast.done') : t('fast.until', { time: at(Date.parse(running.startedAt) + goal * HOUR) })}
            {running.auto && ` ${t('fast.autoTag')}`}
          </p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" className="btn tinted sm" disabled={busy} onClick={() => void end(running)}>{t('fast.end')}</button>
            {d.ateAt && <button type="button" className="btn sm" disabled={busy} onClick={() => void end(running, d.ateAt!)}>{t('fast.endAte', { time: at(d.ateAt) })}</button>}
            <button type="button" className="btn sm" onClick={() => setSheet({ kind: 'end', fast: running })}>{t('fast.endedEarlier')}</button>
          </div>
          {d.ateAt && <p className="small muted mt-2">{t('fast.ate', { time: at(d.ateAt) })}</p>}
        </>
      ) : (
        <>
          <p className="small muted mt-1">
            {conf.auto && sinceMeal !== null && sinceMeal < AUTO_MIN_H ? t('fast.autoWait', { h: clock(sinceMeal), n: AUTO_MIN_H }) : last ? t('fast.last', { h: clock(hoursBetween(last.startedAt, last.endedAt!)) }) : t('fast.idle')}
          </p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button type="button" className="btn tinted sm" disabled={busy} onClick={() => void start()}>{t('fast.start')}</button>
            {d.lastMealAt && <button type="button" className="btn sm" disabled={busy} onClick={() => void start(d.lastMealAt!)}>{t('fast.sinceMeal', { time: at(d.lastMealAt) })}</button>}
            <button type="button" className="btn sm" onClick={() => setSheet({ kind: 'start' })}>{t('fast.startedEarlier')}</button>
          </div>
        </>
      )}
      <FastSheet mode={sheet} onClose={() => setSheet(null)} onStart={start} onEnd={end} />
    </section>
  )
}
