'use client'
// Settings, Fasting: the timer on or off, the usual goal, and whether fasts start by themselves.
import { useEffect, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { GoalPicker } from '@/components/FastSheet'
import Icon from '@/components/Icon'
import { Row, Section, Switch } from '@/components/ui'
import { invalidate } from '@/lib/client/api'
import { usePatchMe } from './usePatchMe'

export function FastingSettings() {
  const { t, user } = useApp()
  const patch = usePatchMe()
  const f = user.settings.fasting
  const save = async (next: { enabled: boolean; goalHours?: number | null; auto?: boolean }) => {
    // pushes and the automatic fasts go by the local day; keep a zone that is already set (the reminders use it)
    const timezone = user.settings.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone
    const ok = await patch({ settings: { fasting: next, ...(timezone ? { timezone } : {}) } })
    if (ok) invalidate('/api/v1/fasts')
  }

  // the stepper reports every tap and digit: save once it rests, or when the page closes
  const [goal, setGoal] = useState<number | null>(f ? f.goalHours : 16)
  const waiting = useRef<{ timer: number; run: () => void } | null>(null)
  function pickGoal(v: number | null) {
    setGoal(v)
    if (waiting.current) window.clearTimeout(waiting.current.timer)
    const run = () => {
      waiting.current = null
      void save({ enabled: true, goalHours: v })
    }
    waiting.current = { timer: window.setTimeout(run, 500), run }
  }
  function toggle(v: boolean) {
    // a goal still waiting to be saved would switch it back on
    if (waiting.current) window.clearTimeout(waiting.current.timer)
    const picked = waiting.current ? { goalHours: goal } : {}
    waiting.current = null
    void save({ enabled: v, ...picked })
  }
  useEffect(
    () => () => {
      const w = waiting.current
      if (!w) return
      window.clearTimeout(w.timer)
      w.run()
    },
    [],
  )

  return (
    <>
      <Section>
        <div className="lrow">
          <span className="lrow-i" style={{ '--tint': 'var(--purple)' } as React.CSSProperties}><Icon name="moon" /></span>
          <span className="lrow-m"><span className="lrow-t">{t('fast.setting')}</span><span className="lrow-s">{t('fast.settingHint')}</span></span>
          <Switch checked={!!f?.enabled} onChange={toggle} label={t('fast.setting')} />
        </div>
        {f?.enabled && (
          <div className="lrow !block">
            <p className="small muted">{t('fast.care')} <a className="text-acc-ink" href="https://findahelpline.com" target="_blank" rel="noreferrer noopener">{t('fast.careLink')}</a></p>
          </div>
        )}
      </Section>
      {f?.enabled && (
        <>
          <Section title={t('fast.goal')}>
            <div className="lrow !block"><GoalPicker value={goal} onChange={pickGoal} /></div>
          </Section>
          <Section>
            <div className="lrow">
              <span className="lrow-i" style={{ '--tint': 'var(--indigo)' } as React.CSSProperties}><Icon name="repeat" /></span>
              <span className="lrow-m"><span className="lrow-t">{t('fast.auto')}</span><span className="lrow-s">{t('fast.autoHint')}</span></span>
              <Switch checked={!!f.auto} onChange={(v) => void save({ enabled: true, auto: v })} label={t('fast.auto')} />
            </div>
          </Section>
        </>
      )}
      <Section>
        <Row icon="history" tint="var(--grey)" title={t('fast.past')} chevron href="/fasting" />
      </Section>
    </>
  )
}
