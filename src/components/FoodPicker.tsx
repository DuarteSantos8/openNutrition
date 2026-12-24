'use client'
// A search sheet that returns one catalogue food (recipe ingredients, photo corrections). It can
// also scan or take a typed barcode (#36), so a packaged product goes into a recipe like on Scan.
import { useCallback, useEffect, useRef, useState } from 'react'
import type { Food } from '@/lib/client/types'
import { api, ApiError, useApi } from '@/lib/client/api'
import { normalizeBarcode, type BarcodeFormat } from '@/lib/barcode'
import { useApp } from './AppProvider'
import { FoodRow } from './FoodRow'
import Icon from './Icon'
import { OnlineSearch } from './OnlineSearch'
import { ScanBox } from './ScanBox'
import { Empty, ErrorBox, Sheet, Skeleton } from './ui'

export function FoodPicker({ open, onClose, onPick, initialQuery = '', scan = false }: { open: boolean; onClose: () => void; onPick: (f: Food) => void; initialQuery?: string; scan?: boolean }) {
  const { t } = useApp()
  return (
    <Sheet open={open} onClose={onClose} title={t('common.search')} full>
      <PickerBody key={initialQuery} initialQuery={initialQuery} onPick={onPick} scan={scan} />
    </Sheet>
  )
}

function PickerBody({ initialQuery, onPick, scan }: { initialQuery: string; onPick: (f: Food) => void; scan: boolean }) {
  const { t } = useApp()
  const [q, setQ] = useState(initialQuery)
  const [dq, setDq] = useState(initialQuery)
  const [scanning, setScanning] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const busy = useRef(false)
  useEffect(() => {
    const id = setTimeout(() => setDq(q.trim()), 250)
    return () => clearTimeout(id)
  }, [q])
  const r = useApi<{ items: Food[] }>(dq.length >= 2 ? `/api/v1/foods?q=${encodeURIComponent(dq)}&pageSize=15` : null)
  // before anything is typed: what was eaten lately, often the very thing that is looked for
  const recent = useApi<{ items: Food[] }>(dq.length < 2 ? '/api/v1/foods/recent' : null)

  const lookup = useCallback(
    async (raw: string, format?: BarcodeFormat) => {
      if (busy.current) return
      const n = normalizeBarcode(raw, format)
      if (!n) return setNote(t('scan.invalid'))
      busy.current = true
      setNote(t('scan.searching', { code: n.canonical }))
      try {
        const qs = format && format !== 'unknown' ? `?format=${format}` : ''
        const res = await api<{ food: Food & { id: string | null } }>(`/api/v1/barcode/${encodeURIComponent(n.canonical)}${qs}`)
        // only a stored food can be an ingredient
        if (res.food.id) {
          setNote(null)
          setScanning(false)
          onPick(res.food as Food)
        } else setNote(t('scan.notFound', { code: n.canonical }))
      } catch (e) {
        const err = e as ApiError
        setNote(err.status === 404 ? `${t('scan.notFound', { code: n.canonical })} ${t('scan.notFoundHint')}` : err.status === 400 ? t('scan.invalid') : err.offline ? t('common.offline') : err.message)
      } finally {
        busy.current = false
      }
    },
    [onPick, t],
  )

  return (
    <>
      <div className="flex gap-2 mb-3">
        <input className="field on2 flex-1" type="search" autoFocus={!scanning} value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('add.searchPlaceholder')} aria-label={t('add.searchPlaceholder')} />
        {scan && (
          <button type="button" className={'iconbtn self-center' + (scanning ? ' on' : '')} aria-pressed={scanning} aria-label={t('scan.title')} onClick={() => { setScanning((s) => !s); setNote(null) }}>
            <Icon name="barcode" />
          </button>
        )}
      </div>
      {scanning && (
        <ScanBox onCode={(c, f) => void lookup(c, f)} note={note} />
      )}
      {!scanning && !q.trim() && !!recent.data?.items.length && (
        <>
          <div className="sec-t"><span>{t('add.tab.recent')}</span></div>
          <section className="sect-b">{recent.data.items.slice(0, 15).map((f) => <FoodRow key={f.id} food={f} onClick={() => onPick(f)} />)}</section>
        </>
      )}
      {r.loading && <Skeleton h={56} />}
      {r.error && !r.data && <ErrorBox error={r.error} onRetry={r.reload} t={t} />}
      {r.data && r.data.items.length === 0 && <Empty icon="magnifier" title={t('add.noResults')} />}
      {r.data && r.data.items.length > 0 && <section className="sect-b">{r.data.items.map((f) => <FoodRow key={f.id} food={f} onClick={() => onPick(f)} />)}</section>}
      {r.data && dq.length >= 2 && <OnlineSearch key={dq} q={dq} onPick={onPick} />}
    </>
  )
}
