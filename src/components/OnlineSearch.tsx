'use client'
// Under the results of a food search: the same word in Open Food Facts or USDA, only when tapped, and what it found.
// Shared by the food lists and the search for an ingredient (#179). Give it the word as `key`, so a new word starts empty.
import { useEffect, useRef, useState } from 'react'
import type { Food } from '@/lib/client/types'
import type { MessageKey } from '@/i18n'
import { api, ApiError, useApi } from '@/lib/client/api'
import { useApp } from './AppProvider'
import { FoodRow } from './FoodRow'
import Icon from './Icon'
import { Empty, ErrorBox } from './ui'

export function OnlineSearch({ q, onPick, pickedIds, children }: { q: string; onPick: (f: Food) => void; pickedIds?: Set<string> | null; /** more rows for the list of buttons */ children?: React.ReactNode }) {
  const { t, user } = useApp()
  const [found, setFound] = useState<{ provider: string; items: Food[]; country?: string | null } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError | null>(null)
  // under a long list the answer would come up out of sight
  const answer = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (found || error) answer.current?.scrollIntoView({ block: found?.items.length ? 'start' : 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [found, error])
  const sources = useApi<{ sources: { id: string; live: boolean }[] }>('/api/v1/sources')
  const live = (id: string) => !!sources.data?.sources.find((s) => s.id === id && s.live)
  // a preferred country (#59): Open Food Facts can stay in it, or search everywhere as before
  const country = user.settings.offCountry ?? null
  const countryName = country ? new Intl.DisplayNames([user.locale], { type: 'region' }).of(country) ?? country : null
  async function search(provider: 'off' | 'usda', inCountry = false) {
    setBusy(true)
    setError(null)
    try {
      const r = await api<{ items: Food[] }>('/api/v1/foods/external-search', { body: { provider, q, inCountry } })
      if (!Array.isArray(r?.items)) throw new ApiError(502, 'bad_answer', 'Unexpected answer from the server')
      setFound({ provider, items: r.items, country: inCountry ? countryName : null })
    } catch (e) {
      setError(e as ApiError)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {(live('off') || live('usda') || !!children) && (
        <div className="sect-b mt-1">
          {live('off') && countryName && (
            <button className="lrow tap" onClick={() => search('off', true)} disabled={busy}>
              <span className="lrow-i" style={{ '--tint': 'var(--blue)' } as React.CSSProperties}><Icon name="mapPin" /></span>
              <span className="lrow-m"><span className="lrow-t">{busy ? t('common.loading') : t('add.searchIn', { country: countryName })}</span></span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
          )}
          {live('off') && (
            <button className="lrow tap" onClick={() => search('off')} disabled={busy}>
              <span className="lrow-i" style={{ '--tint': 'var(--blue)' } as React.CSSProperties}><Icon name="globe" /></span>
              <span className="lrow-m"><span className="lrow-t">{busy && !countryName ? t('common.loading') : countryName ? t('add.searchEverywhere') : t('add.searchOnline')}</span><span className="lrow-s">{t('add.searchOnlineHint')}</span></span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
          )}
          {live('usda') && (
            <button className="lrow tap" onClick={() => search('usda')} disabled={busy}>
              <span className="lrow-i" style={{ '--tint': 'var(--indigo)' } as React.CSSProperties}><Icon name="globe" /></span>
              <span className="lrow-m"><span className="lrow-t">{t('add.searchUsda')}</span></span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
          )}
          {children}
        </div>
      )}
      <div ref={answer} className="scroll-mt-24">
      {error && <div className="mt-3"><ErrorBox error={error} t={t} /></div>}
      {found && (
        <>
          <div className="sec-t"><span>{t('add.onlineResults')}</span><span>{t(`source.${found.provider}` as MessageKey)}{found.country ? ` · ${found.country}` : ''}</span></div>
          {found.items.length === 0 ? <Empty icon="globe" title={t('add.noResults')} /> : <section className="sect-b">{found.items.map((f) => <FoodRow key={f.id} food={f} onClick={() => onPick(f)} checked={pickedIds ? pickedIds.has(f.id) : undefined} />)}</section>}
        </>
      )}
      </div>
    </>
  )
}
