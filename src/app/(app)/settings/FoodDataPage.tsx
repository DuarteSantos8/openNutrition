'use client'
// Settings, Food data: which databases this server shows in search and the food pickers, and
// importing our own CSV tables from a file or a link. Admin only; in the on-phone app the local
// user is the admin. Switching a database off never deletes its foods or logged days.
import { useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { Empty, ErrorBox, Field, Section, Segmented, Skeleton, Switch, errorText, toast } from '@/components/ui'
import { ApiError, api, invalidate, useApi } from '@/lib/client/api'
import type { MessageKey } from '@/i18n'

interface Source {
  id: string
  tableId?: string
  name: string
  live: boolean
  enabled: boolean
  count?: number
  license: { id: string; name: string; url: string; attribution: string }
}

interface Preview {
  id: string
  name: string
  rows: number
  foods: number
  skipped: number
  added: number
  updated: number
  columns: string[]
  sample: string[]
  /** a checked link: the import sends this back so it uses the bytes that were previewed */
  previewToken?: string
}

interface Imported {
  id: string
  name: string
  rows: number
  imported: number
  skipped: number
  updated: number
}

const KNOWN_ERRORS = new Set(['choose_source', 'csv_empty', 'csv_no_name', 'csv_no_rows', 'invalid_table_id', 'too_large', 'bad_url', 'fetch_failed', 'preview_expired'])

export function FoodDataPage() {
  const { t, user } = useApp()
  const sources = useApi<{ sources: Source[] }>(user.role === 'admin' ? '/api/v1/sources' : null)
  const [busy, setBusy] = useState<string | null>(null)
  const [checking, setChecking] = useState(false)
  const [importing, setImporting] = useState(false)
  const [mode, setMode] = useState<'file' | 'link'>('file')
  const [name, setName] = useState('')
  const [license, setLicense] = useState('')
  const [attribution, setAttribution] = useState('')
  const [sourceUrl, setSourceUrl] = useState('')
  const [tableId, setTableId] = useState('')
  const [language, setLanguage] = useState('')
  const [per, setPer] = useState<'g' | 'ml' | 'serving'>('g')
  const [file, setFile] = useState<File | null>(null)
  const [link, setLink] = useState('')
  const [preview, setPreview] = useState<Preview | null>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const revision = useRef(0)
  // every edit makes an earlier preview stale: clear it and discard a check still on its way
  const touch = () => {
    revision.current += 1
    setPreview(null)
  }

  if (user.role !== 'admin') return <Empty icon="lock" title={t('common.notFound')} />

  const tables = sources.data?.sources.filter((s) => s.tableId) ?? []
  const canCheck = name.trim().length > 0 && license.trim().length > 0 && (mode === 'file' ? !!file : link.trim().length > 0)

  function uploadForm(dryRun: boolean) {
    const f = new FormData()
    f.append('name', name.trim())
    f.append('license', license.trim())
    f.append('attribution', attribution.trim())
    f.append('sourceUrl', sourceUrl.trim())
    f.append('tableId', tableId.trim())
    f.append('language', language.trim())
    f.append('per', per)
    if (dryRun) f.append('dryRun', '1')
    if (mode === 'file' && file) f.append('file', file)
    if (mode === 'link') {
      f.append('csvUrl', link.trim())
      if (!dryRun && preview?.previewToken) f.append('previewToken', preview.previewToken)
    }
    return f
  }

  function showError(e: unknown) {
    if (e instanceof ApiError && KNOWN_ERRORS.has(e.code)) toast(t(`fooddata.err.${e.code}` as MessageKey), true)
    else toast(errorText(e, t), true)
  }

  async function check() {
    const rev = revision.current
    setChecking(true)
    setPreview(null)
    try {
      const next = await api<Preview>('/api/v1/admin/sources/import', { form: uploadForm(true) })
      if (revision.current === rev) setPreview(next)
    } catch (e) {
      if (revision.current === rev) showError(e)
    } finally {
      setChecking(false)
    }
  }

  async function runImport() {
    const rev = revision.current
    setImporting(true)
    try {
      const r = await api<Imported>('/api/v1/admin/sources/import', { form: uploadForm(false) })
      invalidate('/api/v1/sources', '/api/v1/foods', '/api/v1/foods/categories', '/api/v1/supplements')
      toast(t('fooddata.imported', { n: r.imported, name: r.name }))
      // keep anything the admin typed while the request was on its way
      if (revision.current === rev) {
        touch()
        setName('')
        setLicense('')
        setAttribution('')
        setSourceUrl('')
        setTableId('')
        setLanguage('')
        setPer('g')
        setFile(null)
        setLink('')
        if (fileInput.current) fileInput.current.value = ''
      }
    } catch (e) {
      // a failure can still have written rows (e.g. the reply was lost): refresh what is shown
      invalidate('/api/v1/sources', '/api/v1/foods', '/api/v1/foods/categories', '/api/v1/supplements')
      // a consumed or expired token needs a fresh check; other failures keep the checked bytes for a retry
      if (e instanceof ApiError && e.code === 'preview_expired') touch()
      showError(e)
    } finally {
      setImporting(false)
    }
  }

  async function toggle(id: string, enabled: boolean) {
    setBusy(id)
    try {
      await api('/api/v1/admin/sources', { method: 'PATCH', body: { id, enabled } })
      invalidate('/api/v1/sources', '/api/v1/foods', '/api/v1/foods/categories', '/api/v1/supplements')
      toast(t('common.saved'))
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(null)
    }
  }

  async function removeTable(id: string, tableName: string) {
    if (!window.confirm(t('fooddata.deleteConfirm', { name: tableName }))) return
    setBusy('csv:' + id)
    try {
      const r = await api<{ deleted: number }>(`/api/v1/admin/sources/tables/${encodeURIComponent(id)}`, { method: 'DELETE' })
      invalidate('/api/v1/sources', '/api/v1/foods', '/api/v1/foods/categories')
      touch()
      toast(t('fooddata.deleted', { n: r.deleted }))
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(null)
    }
  }

  return (
    <>
      {sources.error && <ErrorBox error={sources.error} onRetry={sources.reload} t={t} />}
      {!sources.data && !sources.error && <Skeleton h={160} />}
      {sources.data && (
        <Section title={t('fooddata.sources')} footer={t('fooddata.sourcesHint')}>
          {sources.data.sources.map((s) => (
            <div key={s.id} className="lrow">
              <span className="lrow-i" style={{ '--tint': s.tableId ? 'var(--teal)' : 'var(--blue)' } as React.CSSProperties}>
                <Icon name={s.tableId ? 'download' : 'globe'} />
              </span>
              <span className="lrow-m">
                <span className="lrow-t">
                  {s.name}
                  {s.live && <span className="tag acc ms-2">{t('about.live')}</span>}
                </span>
                <span className="lrow-s">{s.tableId ? `${t('fooddata.foods', { n: s.count ?? 0 })} · ${s.license.attribution}` : s.license.attribution}</span>
              </span>
              <Switch checked={s.enabled} onChange={(v) => void toggle(s.id, v)} label={t('fooddata.show', { name: s.name })} disabled={busy !== null} />
            </div>
          ))}
        </Section>
      )}

      {tables.length > 0 && (
        <Section title={t('fooddata.tables')} footer={t('fooddata.tablesHint')}>
          {tables.map((s) => (
            <div key={s.id} className="lrow">
              <span className="lrow-m">
                <span className="lrow-t">{s.name}</span>
                <span className="lrow-s">{t('fooddata.foods', { n: s.count ?? 0 })} · {s.tableId}</span>
              </span>
              <button type="button" className="btn danger xs" disabled={busy !== null} onClick={() => void removeTable(s.tableId!, s.name)}>
                {t('common.delete')}
              </button>
            </div>
          ))}
        </Section>
      )}

      <section className="card">
        <h2 className="h-ic"><Icon name="download" />{t('fooddata.import')}</h2>
        <p className="small muted mb-3">{t('fooddata.importHint')}</p>
        <div className="mb-3">
          <Segmented value={mode} onChange={(v) => { setMode(v); touch() }} label={t('fooddata.import')} options={[{ value: 'file', label: t('fooddata.fromFile') }, { value: 'link', label: t('fooddata.fromLink') }]} />
        </div>
        {mode === 'file' ? (
          <label className="lrow tap">
            <span className="lrow-i" style={{ '--tint': 'var(--blue)' } as React.CSSProperties}><Icon name="download" /></span>
            <span className="lrow-m">
              <span className="lrow-t text-acc-ink">{file ? file.name : t('fooddata.chooseFile')}</span>
            </span>
            <input ref={fileInput} type="file" accept=".csv,text/csv,text/plain" className="sr-only" aria-label={t('fooddata.chooseFile')} onChange={(e) => { setFile(e.target.files?.[0] ?? null); touch() }} />
          </label>
        ) : (
          <Field label={t('fooddata.link')} hint={t('fooddata.linkHint')}>
            {(id) => <input id={id} className="field on2" type="url" inputMode="url" value={link} maxLength={500} placeholder="https://…" onChange={(e) => { setLink(e.target.value); touch() }} />}
          </Field>
        )}
        <div className="mt-3">
          <Field label={t('fooddata.name')}>
            {(id) => <input id={id} className="field on2" value={name} maxLength={120} onChange={(e) => { setName(e.target.value); touch() }} />}
          </Field>
          <Field label={t('common.licence')}>
            {(id) => <input id={id} className="field on2" value={license} maxLength={120} placeholder="CC-BY-4.0" onChange={(e) => { setLicense(e.target.value); touch() }} />}
          </Field>
          <Field label={t('fooddata.attribution')}>
            {(id) => <input id={id} className="field on2" value={attribution} maxLength={240} onChange={(e) => { setAttribution(e.target.value); touch() }} />}
          </Field>
          <Field label={t('fooddata.sourceUrl')}>
            {(id) => <input id={id} className="field on2" type="url" value={sourceUrl} maxLength={300} placeholder="https://…" onChange={(e) => { setSourceUrl(e.target.value); touch() }} />}
          </Field>
          <Field label={t('fooddata.tableId')} hint={t('fooddata.tableIdHint')}>
            {(id) => <input id={id} className="field on2" value={tableId} maxLength={24} placeholder="ifct" onChange={(e) => { setTableId(e.target.value); touch() }} />}
          </Field>
          <Field label={t('fooddata.language')} hint={t('fooddata.languageHint')}>
            {(id) => <input id={id} className="field on2" value={language} maxLength={20} placeholder="en" onChange={(e) => { setLanguage(e.target.value); touch() }} />}
          </Field>
          <div style={{ marginBottom: 12 }}>
            <div className="lbl">{t('contribute.basis')}</div>
            <Segmented value={per} onChange={(v) => { setPer(v); touch() }} label={t('contribute.basis')} options={[{ value: 'g', label: t('common.per100g') }, { value: 'ml', label: t('common.per100ml') }, { value: 'serving', label: t('common.perServing') }]} />
          </div>
          <button type="button" className="btn primary" disabled={checking || importing || !canCheck} onClick={() => void check()}>
            {checking ? t('common.loading') : t('fooddata.check')}
          </button>
        </div>
      </section>

      {preview && (
        <section className="card" aria-labelledby="csv-preview-h">
          <h2 id="csv-preview-h" className="h-ic"><Icon name="checkCircle" />{t('fooddata.previewTitle')}</h2>
          <p className="mt-1">{t('fooddata.previewCount', { rows: preview.rows, foods: preview.foods, skipped: preview.skipped })}</p>
          <p className="small muted mt-1">{t('fooddata.previewId', { id: preview.id })}</p>
          {preview.added > 0 && <p className="small mt-1">{t('fooddata.previewNew', { n: preview.added })}</p>}
          {preview.updated > 0 && <p className="small mt-1">{t('fooddata.previewReplace', { n: preview.updated })}</p>}
          {preview.sample.length > 0 && <p className="small muted mt-1">{t('fooddata.previewSample', { names: preview.sample.join(', ') })}</p>}
          <button type="button" className="btn primary mt-3" disabled={importing} onClick={() => void runImport()}>
            {importing ? t('common.loading') : t('fooddata.importButton')}
          </button>
        </section>
      )}
    </>
  )
}
