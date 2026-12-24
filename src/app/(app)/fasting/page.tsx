'use client'
// Every fast: the running one, the last seven in two numbers, and the past ones to edit or delete.
import { useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { FastingCard } from '@/components/FastingCard'
import { FastSheet, fastError, fastsPath, useFastTime, type FastSheetMode } from '@/components/FastSheet'
import Icon from '@/components/Icon'
import { SwipeRow } from '@/components/SwipeRow'
import { ErrorBox, Header, Row, Section, Skeleton, toast } from '@/components/ui'
import { api, invalidate, useApi } from '@/lib/client/api'
import { PENDING } from '@/lib/client/outbox'
import { clock, hoursBetween, reachedGoal, type Fast, type FastsAnswer } from '@/lib/fasting'

export default function FastingPage() {
  const { t, fmt, user } = useApp()
  const at = useFastTime()
  const data = useApi<FastsAnswer>(fastsPath())
  // pages after the first; dropped after a change, the first page is fresh then
  const [older, setOlder] = useState<{ items: Fast[]; next: string | null } | null>(null)
  const [sheet, setSheet] = useState<FastSheetMode | null>(null)
  const [busy, setBusy] = useState(false)
  const d = data.data
  const next = older ? older.next : (d?.next ?? null)
  const seen = new Set(d?.items.map((f) => f.id))
  const items = [...(d?.items ?? []), ...(older?.items ?? []).filter((f) => !seen.has(f.id))]
  const on = !!user.settings.fasting?.enabled

  async function more() {
    if (!next || busy) return
    setBusy(true)
    try {
      const r = await api<FastsAnswer>(fastsPath('', `&before=${encodeURIComponent(next)}`))
      setOlder((o) => ({ items: [...(o?.items ?? []), ...r.items], next: r.next }))
    } catch (e) {
      toast(fastError(e, t), true)
    }
    setBusy(false)
  }
  const changed = () => {
    setOlder(null)
    invalidate('/api/v1/fasts')
  }
  async function remove(f: Fast) {
    try {
      await api(fastsPath('/' + f.id), { method: 'DELETE' })
      changed()
      toast(t('common.deleted'), false, {
        label: t('common.undo'),
        run: () =>
          void api('/api/v1/fasts', { hint: { name: t('fast.title') }, body: { startedAt: f.startedAt, endedAt: f.endedAt, goalHours: f.goalHours, note: f.note } })
            .then(changed)
            .catch((e) => toast(fastError(e, t), true)),
      })
    } catch (e) {
      toast(fastError(e, t), true)
    }
  }

  const row = (f: Fast) => {
    const inner = (
      <>
        <span className="lrow-m">
          <span className="lrow-t num">{t('fast.len', { h: clock(hoursBetween(f.startedAt, f.endedAt!)) })}</span>
          <span className="lrow-s">{at(f.startedAt)} – {at(f.endedAt!)}</span>
          {(f.auto || f.note) && <span className="lrow-s whitespace-pre-line">{f.note ?? t('fast.autoTag')}</span>}
        </span>
        {f.goalHours !== null && (
          <span className="lrow-v !text-[0.875rem] !inline-flex items-center gap-1 whitespace-nowrap" style={reachedGoal(f) ? { color: 'var(--green-t)' } : undefined}>
            {reachedGoal(f) && <Icon name="check" label={t('fast.reached')} />}
            {t('fast.goalShort', { h: fmt.num(f.goalHours, 1) })}
          </span>
        )}
      </>
    )
    // still waiting to be sent: there is nothing on the server to change yet
    if (f.id.startsWith(PENDING)) return <div key={f.id} className="lrow">{inner}</div>
    return (
      <SwipeRow key={f.id} onDelete={() => void remove(f)} deleteLabel={t('common.delete')}>
        <button type="button" className="lrow tap" onClick={() => setSheet({ kind: 'edit', fast: f })}>
          {inner}
          <span className="lrow-c"><Icon name="chevronRight" /></span>
        </button>
      </SwipeRow>
    )
  }

  return (
    <>
      <Header title={t('fast.title')} back={{ label: t('tab.today'), to: '/' }} />
      {on ? <FastingCard page /> : <Section><Row icon="moon" tint="var(--purple)" title={t('fast.setting')} subtitle={t('fast.off')} chevron href="/settings/fasting" /></Section>}
      {data.error && <ErrorBox error={data.error} onRetry={data.reload} t={t} stale={!!d} />}
      {!d && !data.error && <><Skeleton h={90} /><Skeleton h={180} /></>}
      {d?.summary && d.summary.count > 1 && (
        <Section title={t('fast.sum', { n: d.summary.count })}>
          <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('fast.avg')}</span></span><span className="lrow-v num">{t('fast.len', { h: clock(d.summary.avgHours) })}</span></div>
          <div className="lrow"><span className="lrow-m"><span className="lrow-t">{t('fast.longest')}</span></span><span className="lrow-v num">{t('fast.len', { h: clock(d.summary.longestHours) })}</span></div>
        </Section>
      )}
      {d && (
        <>
          <Section title={t('fast.past')} footer={items.length ? undefined : t('fast.empty')}>
            {items.map(row)}
            <button type="button" className="lrow tap acc" onClick={() => setSheet({ kind: 'add' })}>
              <span className="lrow-i"><Icon name="plus" /></span>
              <span className="lrow-t">{t('fast.addPast')}</span>
            </button>
          </Section>
          {next && <button type="button" className="btn mb-4" disabled={busy} onClick={() => void more()}>{t('common.loadMore')}</button>}
          {on && <Section><Row icon="gear" tint="var(--grey)" title={t('settings.title')} chevron href="/settings/fasting" /></Section>}
        </>
      )}
      <FastSheet mode={sheet} onClose={() => setSheet(null)} onDelete={(f) => void remove(f)} onSaved={() => setOlder(null)} />
    </>
  )
}
