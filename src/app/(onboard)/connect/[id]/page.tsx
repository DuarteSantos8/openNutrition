'use client'
// The consent screen of an AI assistant connecting through MCP (docs/MCP.md). The assistant sent
// the person here from its own sign-in; they see who asks and where the answer goes, tick what it
// may do (reading is always part of it; everything else starts off, marked when the assistant asked) and
// pick how long the connection lasts. Allow or Deny sends the browser back to the assistant.
import { useParams } from 'next/navigation'
import { useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { Empty, ErrorBox, Header, Section, Segmented, Skeleton, Switch, errorText, toast } from '@/components/ui'
import { ApiError, api, useApi } from '@/lib/client/api'
import type { MessageKey } from '@/i18n/en'

type Scope = 'nutrition:read' | 'nutrition:write' | 'nutrition:delete' | 'targets:write' | 'catalogue:write'
interface View {
  id: string
  client: { name: string; kind: 'dcr' | 'cimd'; host: string | null; redirectHost: string; loopback: boolean }
  requested: Scope[]
  available: Scope[]
  grantDays: number[]
}

const LABELS: Record<Scope, [MessageKey, MessageKey]> = {
  'nutrition:read': ['connect.read', 'connect.readSub'],
  'nutrition:write': ['connect.write', 'connect.writeSub'],
  'nutrition:delete': ['connect.delete', 'connect.deleteSub'],
  'targets:write': ['connect.targets', 'connect.targetsSub'],
  'catalogue:write': ['connect.catalogue', 'connect.catalogueSub'],
}

export default function ConnectPage() {
  const { t } = useApp()
  const { id } = useParams<{ id: string }>()
  const r = useApi<View>(`/api/v1/connect/${encodeURIComponent(id)}`)
  const [picked, setPicked] = useState<Set<Scope> | null>(null)
  const [days, setDays] = useState('90')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // reading only, until the person switches more on (what the assistant asked for is marked)
  const chosen = picked ?? new Set<Scope>(['nutrition:read'])

  async function answer(allow: boolean) {
    setBusy(true)
    try {
      const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone
      const res = allow
        ? await api<{ redirect: string }>(`/api/v1/connect/${encodeURIComponent(id)}/approve`, { body: { scopes: [...chosen], days: Number(days), timezone } })
        : await api<{ redirect: string }>(`/api/v1/connect/${encodeURIComponent(id)}/deny`, { body: {} })
      window.location.assign(res.redirect)
    } catch (e) {
      // 404 is the one terminal answer (unknown, expired or answered). Anything else, a dropped
      // connection included, may be retried; the reload shows an answer that did get through.
      if (e instanceof ApiError && e.status === 404) return setFailed(true)
      toast(errorText(e, t), true)
      // the buttons come back once the reload has shown whether the answer got through
      await r.reload()
      setBusy(false)
    }
  }

  const gone = failed || r.error?.status === 404
  return (
    <>
      <Header title={t('connect.title')} />
      {gone && <Empty icon="shield" title={t('connect.title')}>{t('connect.gone')}</Empty>}
      {!gone && r.error && <ErrorBox error={r.error} onRetry={r.reload} t={t} />}
      {!gone && !r.data && !r.error && <Skeleton h={240} />}
      {!gone && r.data && (
        <>
          <section className="sect-b mb-3 p-4">
            <h2 className="text-[1.125rem] font-semibold mb-2">{t('connect.asks', { name: r.data.client.name })}</h2>
            <p className="small muted mb-1">{r.data.client.host ? t('connect.verified', { host: r.data.client.host }) : t('connect.registered')}</p>
            <p className="small muted">{t('connect.sendsTo', { host: r.data.client.redirectHost })}</p>
            {r.data.client.loopback && <p className="small mt-2" role="note" style={{ color: 'var(--orange)' }}>{t('connect.loopback')}</p>}
          </section>
          <Section title={t('connect.what')}>
            {r.data.available.map((s) => {
              const [title, sub] = LABELS[s]
              const read = s === 'nutrition:read'
              return (
                <div className="lrow" key={s}>
                  <span className="lrow-m">
                    <span className="lrow-t">{t(title)}</span>
                    <span className="lrow-s">{read ? `${t(sub)} · ${t('connect.always')}` : r.data!.requested.includes(s) ? `${t(sub)} · ${t('connect.asked')}` : t(sub)}</span>
                  </span>
                  <Switch
                    checked={chosen.has(s)}
                    disabled={read || busy}
                    label={t(title)}
                    onChange={(on) => {
                      const next = new Set(chosen)
                      if (on) next.add(s)
                      else next.delete(s)
                      setPicked(next)
                    }}
                  />
                </div>
              )
            })}
          </Section>
          <Section title={t('connect.lifetime')}>
            <div className="p-2">
              <Segmented
                value={days}
                onChange={setDays}
                options={r.data.grantDays.map((d) => ({ value: String(d), label: d === 0 ? t('connect.forever') : t('connect.days', { n: d }) }))}
              />
            </div>
          </Section>
          <div className="flex gap-2 mb-3">
            <button type="button" className="btn tinted flex-1" disabled={busy} onClick={() => void answer(false)}>{t('connect.deny')}</button>
            <button type="button" className="btn primary flex-1" disabled={busy} onClick={() => void answer(true)}>{t('connect.allow')}</button>
          </div>
          <p className="small muted px-1">{t('connect.hint')}</p>
        </>
      )}
    </>
  )
}
