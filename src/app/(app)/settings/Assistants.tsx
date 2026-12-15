'use client'
// Settings, Your data, Connected apps: AI assistants through MCP (docs/MCP.md). The address to
// paste into Claude or ChatGPT, short steps, every connection with what it may do, last use and
// end, Revoke, and a token for local tools. Hidden while MCP is off on the server (404).
import { useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { Section, Segmented, Sheet, Switch, toast, errorText } from '@/components/ui'
import { api, invalidate, useApi } from '@/lib/client/api'
import type { MessageKey } from '@/i18n/en'

type Scope = 'nutrition:read' | 'nutrition:write' | 'nutrition:delete' | 'targets:write' | 'catalogue:write'
interface Item { id: string; name: string; kind: 'oauth' | 'token'; hint: string | null; scopes: Scope[]; createdAt: string; lastUsedAt: string | null; expiresAt: string | null }

const SCOPES: { scope: Scope; title: MessageKey; sub: MessageKey }[] = [
  { scope: 'nutrition:read', title: 'connect.read', sub: 'connect.readSub' },
  { scope: 'nutrition:write', title: 'connect.write', sub: 'connect.writeSub' },
  { scope: 'nutrition:delete', title: 'connect.delete', sub: 'connect.deleteSub' },
  { scope: 'targets:write', title: 'connect.targets', sub: 'connect.targetsSub' },
  { scope: 'catalogue:write', title: 'connect.catalogue', sub: 'connect.catalogueSub' },
]

export function AssistantsSection() {
  const { t, fmt } = useApp()
  const r = useApi<{ endpoint: string; items: Item[] }>('/api/v1/me/assistants')
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('Claude Code')
  const [scopes, setScopes] = useState<Scope[]>(['nutrition:read'])
  const [made, setMade] = useState<string | null>(null)
  const [days, setDays] = useState('90')
  const [busy, setBusy] = useState(false)
  const [sheetKey, setSheetKey] = useState(0) // bumped when a close is refused: a swipe has already moved the sheet offscreen, a fresh Sheet is back in place
  const pending = useRef(false) // a token request is in flight: no second one, the sheet stays
  if (!r.data) return null
  const copy = (s: string) => navigator.clipboard?.writeText(s).then(() => toast(t('common.copy')))
  const scopeNames = (list: Scope[]) => SCOPES.filter((s) => list.includes(s.scope)).map((s) => t(s.title)).join(', ')
  const day = (iso: string) => fmt.date(iso.slice(0, 10), { day: 'numeric', month: 'short', year: 'numeric' })
  return (
    <>
      <Section title={t('assistants.title')} footer={t('assistants.footer')}>
        <div className="lrow">
          <span className="lrow-i" style={{ '--tint': 'var(--purple)' } as React.CSSProperties}><Icon name="sparkles" /></span>
          <span className="lrow-m"><span className="lrow-t">{t('assistants.address')}</span><span className="lrow-s break-all">{r.data.endpoint}</span></span>
          <button className="btn tinted xs" onClick={() => void copy(r.data!.endpoint)} aria-label={t('common.copy')}><Icon name="copy" /></button>
        </div>
        <div className="lrow"><span className="lrow-m"><span className="lrow-s">{t('assistants.claude')}</span></span></div>
        <div className="lrow"><span className="lrow-m"><span className="lrow-s">{t('assistants.chatgpt')}</span></span></div>
        {r.data.items.length === 0 && <div className="lrow"><span className="lrow-m"><span className="lrow-s">{t('assistants.none')}</span></span></div>}
        {r.data.items.map((a) => (
          <div key={a.id} className="lrow">
            <span className="lrow-i" style={{ '--tint': 'var(--grey)' } as React.CSSProperties}><Icon name={a.kind === 'oauth' ? 'sparkles' : 'key'} /></span>
            <span className="lrow-m">
              <span className="lrow-t">{a.name}{a.hint ? ` …${a.hint}` : ''}</span>
              <span className="lrow-s">
                {scopeNames(a.scopes)} · {a.lastUsedAt ? t('assistants.lastUsed', { date: day(a.lastUsedAt) }) : t('assistants.notUsed')}
                {a.expiresAt ? ` · ${t('assistants.until', { date: day(a.expiresAt) })}` : ''}
              </span>
            </span>
            <button className="btn danger xs" onClick={async () => {
              if (!window.confirm(t('settings.revokeConfirm', { name: a.name }))) return
              try {
                await api(`/api/v1/me/tokens/${a.id}`, { method: 'DELETE' })
                invalidate('/api/v1/me/assistants')
              } catch (e) {
                toast(errorText(e, t), true)
              }
            }}>{t('settings.revoke')}</button>
          </div>
        ))}
        <button className="lrow tap acc" onClick={() => { setMade(null); setScopes(['nutrition:read']); setDays('90'); setOpen(true) }}>
          <span className="lrow-i"><Icon name="plus" /></span>
          <span className="lrow-t">{t('assistants.newToken')}</span>
        </button>
      </Section>
      <Sheet key={sheetKey} open={open} onClose={() => { if (pending.current) setSheetKey((k) => k + 1); else setOpen(false) }} title={t('assistants.newToken')}>
        {made ? (
          <>
            <div className="banner"><Icon name="warning" /><span>{t('settings.tokenOnce')}</span></div>
            <code className="block break-all rounded-[10px] bg-surface p-3 mb-3 text-[0.8125rem]">{made}</code>
            <button className="btn tinted mb-3" onClick={() => void copy(made)}><Icon name="copy" /> {t('common.copy')}</button>
            <p className="small muted mb-1">{t('assistants.example')}</p>
            <code className="block break-all rounded-[10px] bg-surface p-3 text-[0.75rem]">{`claude mcp add --transport http opennutrition ${r.data.endpoint} --header "Authorization: Bearer ${made}"`}</code>
          </>
        ) : (
          <>
            <p className="small muted mb-3">{t('assistants.newTokenHint')}</p>
            <label className="lbl" htmlFor="as-name">{t('settings.tokenName')}</label>
            <input id="as-name" className="field on2 mb-3" value={name} onChange={(e) => setName(e.target.value)} />
            <span className="lbl">{t('connect.what')}</span>
            <div className="mb-3">
              {SCOPES.map((s) => (
                <div key={s.scope} className="lrow">
                  <span className="lrow-m"><span className="lrow-t">{t(s.title)}</span><span className="lrow-s">{t(s.sub)}</span></span>
                  <Switch
                    checked={scopes.includes(s.scope)}
                    disabled={s.scope === 'nutrition:read'}
                    label={t(s.title)}
                    onChange={(on) => setScopes((cur) => SCOPES.map((x) => x.scope).filter((x) => (x === s.scope ? on : cur.includes(x))))}
                  />
                </div>
              ))}
            </div>
            <span className="lbl">{t('assistants.lifetime')}</span>
            <div className="mb-3">
              <Segmented value={days} onChange={setDays} options={[30, 90, 365, 0].map((d) => ({ value: String(d), label: d === 0 ? t('connect.forever') : t('connect.days', { n: d }) }))} />
            </div>
            <button className="btn primary" disabled={busy || !name.trim()} onClick={async () => {
              if (pending.current) return
              pending.current = true
              setBusy(true)
              try {
                const res = await api<{ token: string }>('/api/v1/me/assistants', { body: { name: name.trim(), scopes, days: Number(days) } })
                setMade(res.token)
                invalidate('/api/v1/me/assistants')
              } catch (e) {
                toast(errorText(e, t), true)
              } finally {
                pending.current = false
                setBusy(false)
              }
            }}>{busy ? t('common.loading') : t('assistants.newToken')}</button>
          </>
        )}
      </Sheet>
    </>
  )
}
