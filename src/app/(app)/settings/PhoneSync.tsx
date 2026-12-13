'use client'
// Settings → Privacy & data, in the on-phone app only: keep this phone in step with the person's own
// server (#68). The phone keeps working without it; changes go both ways whenever it answers.
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { Row, Section, toast } from '@/components/ui'
import { connectServer, disconnectServer, SYNC_EVENT, SyncError, syncNow, syncStatus, UNREACHABLE, type SyncEventDetail, type SyncStatus } from '@/lib/client/deviceSync'

export function PhoneSync() {
  const { t, user } = useApp()
  const [status, setStatus] = useState<SyncStatus | null>(null)
  const [server, setServer] = useState('')
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState<'connect' | 'sync' | 'stop' | null>(null)

  useEffect(() => {
    void syncStatus().then(setStatus).catch(() => setStatus({ connected: false }))
    // rounds in the background (a timer, a change, the app coming back) keep the card current
    const on = (e: Event) => setStatus((e as CustomEvent<SyncEventDetail>).detail.status)
    window.addEventListener(SYNC_EVENT, on)
    return () => window.removeEventListener(SYNC_EVENT, on)
  }, [])

  const failed = (e: unknown) => {
    if (e instanceof SyncError && e.code === 'invalid_code') return t('local.sync.badCode')
    if (!(e instanceof SyncError)) return t('local.sync.unreachable')
    return t('local.sync.failed', { error: e.message })
  }

  async function connect() {
    setBusy('connect')
    try {
      setStatus(await connectServer(server, code))
      setCode('')
      toast(t('local.sync.done'))
    } catch (e) {
      toast(failed(e), true)
      setStatus(await syncStatus().catch(() => null))
    } finally {
      setBusy(null)
    }
  }

  async function now() {
    setBusy('sync')
    try {
      setStatus(await syncNow())
      toast(t('local.sync.done'))
    } catch (e) {
      toast(failed(e), true)
      setStatus(await syncStatus().catch(() => null))
    } finally {
      setBusy(null)
    }
  }

  async function stop() {
    if (!window.confirm(t('local.sync.stopConfirm'))) return
    setBusy('stop')
    try {
      setStatus(await disconnectServer())
    } finally {
      setBusy(null)
    }
  }

  if (!status) return null
  const errorText = status.lastError === UNREACHABLE ? t('local.sync.unreachable') : status.lastError ? t('local.sync.failed', { error: status.lastError }) : null
  const host = status.server?.replace(/^https?:\/\//, '') ?? ''
  const when = status.lastSyncAt ? t('local.sync.last', { time: new Date(status.lastSyncAt).toLocaleString(user.locale, { dateStyle: 'medium', timeStyle: 'short' }) }) : t('local.sync.never')

  if (status.connected) {
    return (
      <Section title={t('local.sync.title')} footer={t('local.sync.hint')}>
        <Row icon={errorText ? 'warning' : 'checkCircle'} tint={errorText ? 'var(--orange)' : 'var(--green)'} title={t('local.sync.connected', { host })} subtitle={when} />
        {errorText && (
          <div className="banner bad mx-4 my-2">
            <Icon name="warning" />
            <span>{errorText}</span>
          </div>
        )}
        {!!status.problems?.length && <Row icon="warning" tint="var(--orange)" title={t('local.sync.problems', { n: status.problems.length })} subtitle={status.problems.slice(0, 3).map((p) => `${p.table}: ${p.message ?? p.reason}`).join(' · ')} />}
        <Row icon="arrowsCycle" tint="var(--blue)" title={busy === 'sync' ? t('common.loading') : t('local.sync.now')} onClick={busy ? undefined : () => void now()} />
        <Row icon="cloudSlash" tint="var(--red)" danger title={busy === 'stop' ? t('common.loading') : t('local.sync.stop')} onClick={busy ? undefined : () => void stop()} />
      </Section>
    )
  }

  return (
    <section className="sect" id="phone-sync">
      <span className="sect-t">{t('local.sync.title')}</span>
      <div className="sect-b p-4">
        <p className="small muted mb-3">{t('local.sync.hint')}</p>
        <label className="lbl" htmlFor="sync-server">{t('local.sync.address')}</label>
        <input id="sync-server" className="field on2 mb-3" inputMode="url" autoCapitalize="off" autoCorrect="off" placeholder="192.168.1.10:3443" value={server} onChange={(e) => setServer(e.target.value)} />
        <label className="lbl" htmlFor="sync-code">{t('local.sync.code')}</label>
        <input id="sync-code" className="field on2 mb-1 num" autoCapitalize="characters" autoCorrect="off" autoComplete="one-time-code" placeholder="XXXX-XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} />
        <p className="small muted mb-3">{t('local.sync.codeHint')}</p>
        {errorText && <p className="small" style={{ color: 'var(--red)' }}>{errorText}</p>}
        <button className="btn primary" disabled={!!busy || !server.trim() || code.replace(/[^a-z0-9]/gi, '').length < 12} onClick={() => void connect()}>
          {busy === 'connect' ? t('common.loading') : t('local.sync.connect')}
        </button>
      </div>
    </section>
  )
}
