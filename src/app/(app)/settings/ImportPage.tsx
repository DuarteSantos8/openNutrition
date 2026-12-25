'use client'
// Switching from another app: choose its CSV export, see what would come over, import, and undo the
// whole thing with one tap if it was not what you wanted. Own recipes and foods come the same way, from
// the template (LibraryPreview.tsx).
import { useEffect, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import Icon from '@/components/Icon'
import { Row, Section, Sheet, toast, errorText } from '@/components/ui'
import type { MessageKey } from '@/i18n'
import { api, ApiError, invalidate, useApi } from '@/lib/client/api'
import { saveFromApi } from '@/lib/client/saveFile'
import type { LibraryChoices, LibraryPlan } from '@/lib/import/library-plan'
import { forgetAnswers, LibraryPreview } from './LibraryPreview'

interface Preview {
  appName: string
  files: { name: string; kind: 'food' | 'weight' | 'foods'; rows: number; skipped: number }[]
  unreadable: string[]
  /** own recipes and foods, when one of the files is a library file */
  library: LibraryPlan | null
  entries: number
  weights: number
  /** own foods and recipes */
  foods: number
  /** goal weight that comes along (only when none is set) */
  goalKg: number | null
  duplicates: number
  days: number
  from: string | null
  to: string | null
  sample: { date: string; meal: string; name: string; energy?: number }[]
}
interface Run {
  id: string
  app: string
  fileNames: string[]
  stats: { entries: number; weights: number; foods?: number; recipes?: number; days: number; from: string | null; to: string | null }
  createdAt: string
  undoneAt: string | null
}

const APP_NAMES: Record<string, string> = { myfitnesspal: 'MyFitnessPal', cronometer: 'Cronometer', loseit: 'Lose It!', lifesum: 'Lifesum', generic: 'CSV' }

/** the columns of the library file, as the template names them */
const COLUMNS: [string, MessageKey][] = [
  ['recipe', 'lib.col.recipe'],
  ['portions', 'lib.col.portions'],
  ['cooked_weight_g', 'lib.col.cooked'],
  ['name, brand', 'lib.col.name'],
  ['amount, unit', 'lib.col.amount'],
  ['grams', 'lib.col.grams'],
  ['energy_kcal, protein_g, carbs_g, fat_g, …', 'lib.col.nutrients'],
]

/** The files being looked at, kept while the app is open: going back or to another tab does not lose them. */
interface Chosen { user: string; files: File[]; library: boolean }
let chosen: Chosen | null = null
const remember = (c: Chosen | null) => void (chosen = c)

export function ImportPage() {
  const { t, fmt, user } = useApp()
  const [before] = useState(() => (chosen?.user === user.id ? chosen : null))
  const [library, setLibrary] = useState(before?.library ?? false)
  const [help, setHelp] = useState(false)
  const [files, setFiles] = useState<File[]>(before?.files ?? [])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [busy, setBusy] = useState(!!before)
  const runs = useApi<{ items: Run[] }>('/api/v1/imports')

  const form = (list: File[], previewOnly: boolean, choices?: LibraryChoices) => {
    const f = new FormData()
    for (const x of list) f.append('files', x)
    if (previewOnly) f.append('preview', '1')
    if (choices) f.append('choices', JSON.stringify(choices))
    return f
  }
  // "too much" is the one refusal a person can do something about
  const failed = (e: unknown) => toast(e instanceof ApiError && (e.code === 'too_many_rows' || e.code === 'file_too_large' || e.code === 'too_large') ? t('import.tooBig') : errorText(e, t), true)
  async function look(list: File[]) {
    try {
      const p = await api<Preview>('/api/v1/imports', { form: form(list, true) })
      if (chosen?.files === list) setPreview(p)
    } catch (e) {
      if (chosen?.files === list) failed(e)
    } finally {
      if (chosen?.files === list) setBusy(false)
    }
  }
  function choose(list: File[], own: boolean) {
    // the picker was closed without a file: what was there stays
    if (!list.length) return
    remember({ user: user.id, files: list, library: own })
    setLibrary(own)
    setFiles(list)
    setPreview(null)
    setBusy(true)
    void look(list)
  }
  useEffect(() => {
    if (!before) return
    const start = setTimeout(() => void look(before.files))
    return () => clearTimeout(start)
    // once, for the files that were there when the page opened
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  async function template() {
    try {
      await saveFromApi('/api/v1/imports/template', 'opennutrition-library.csv')
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  async function run(choices?: LibraryChoices) {
    setBusy(true)
    try {
      const r = await api<{ import: Run }>('/api/v1/imports', { form: form(files, false, choices) })
      invalidate('/api/v1/imports', '/api/v1/diary/', '/api/v1/analytics/', '/api/v1/body-weights', '/api/v1/checkin', '/api/v1/foods', '/api/v1/recipes', '/api/v1/me')
      const s = r.import.stats
      toast(s.recipes !== undefined && !s.entries && !s.weights ? t('lib.done', { r: s.recipes, f: s.foods ?? 0 }) : t('import.done', { n: s.entries, w: s.weights }))
      remember(null)
      setFiles([])
      setPreview(null)
    } catch (e) {
      failed(e)
    } finally {
      setBusy(false)
    }
  }
  async function undo(id: string) {
    try {
      const r = await api<{ entries: number; weights: number; foods?: number; recipes?: number; kept?: number }>(`/api/v1/imports/${id}`, { method: 'DELETE' })
      invalidate('/api/v1/imports', '/api/v1/diary/', '/api/v1/analytics/', '/api/v1/body-weights', '/api/v1/checkin', '/api/v1/foods', '/api/v1/recipes')
      // answers may name foods that are gone now
      forgetAnswers()
      const back = r.recipes !== undefined && !r.entries && !r.weights ? t('lib.undone', { r: r.recipes, f: r.foods ?? 0 }) : r.foods ? t('import.undoneFoods', { n: r.entries, w: r.weights, f: r.foods }) : t('import.undone', { n: r.entries, w: r.weights })
      toast([back, r.kept ? t('lib.kept', { n: r.kept }) : ''].filter(Boolean).join(' '))
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }

  const chooser = (own: boolean, label: string, hint?: string) => (
    <label className="lrow tap">
      <span className="lrow-i" style={{ '--tint': 'var(--blue)' } as React.CSSProperties}><Icon name="download" /></span>
      <span className="lrow-m">
        <span className="lrow-t text-acc-ink">{files.length && own === library ? files.length === 1 ? t('import.chosenOne') : t('import.chosen', { n: files.length }) : label}</span>
        {hint && <span className="lrow-s">{hint}</span>}
      </span>
      <input
        type="file"
        accept=".csv,text/csv,text/plain"
        multiple
        className="sr-only"
        aria-label={label}
        onChange={(e) => {
          choose([...(e.target.files ?? [])], own)
          // the same file corrected and chosen again has to count as a change
          e.target.value = ''
        }}
      />
    </label>
  )
  // the diary part of the files, or nothing readable at all
  const diary = preview && (preview.files.length > 0 || !preview.library) ? preview : null

  // rows of the diary files that make no sense: said here, or nobody would miss them
  const left = diary?.files.reduce((a, f) => a + f.skipped, 0) ?? 0

  const fileKey = [user.id, ...files.map((f) => `${f.name} ${f.size} ${f.lastModified}`)].join('/')

  return (
    <>
      <Section footer={t('import.how')}>
        {chooser(false, t('import.choose'), t('import.apps'))}
      </Section>
      <Section title={t('lib.title')} footer={t('lib.how')}>
        <Row icon="note" tint="var(--green)" title={t('lib.template')} onClick={() => void template()} />
        <Row icon="info" tint="var(--grey)" title={t('lib.columns')} chevron onClick={() => setHelp(true)} />
        {chooser(true, t('lib.choose'))}
      </Section>
      <Sheet open={help} onClose={() => setHelp(false)} title={t('lib.columns')}>
        <p className="mb-3">{t('lib.col.intro')}</p>
        <section className="sect-b !bg-surface-2 mb-3">
          {COLUMNS.map(([col, key]) => (
            <div key={col} className="lrow">
              <span className="lrow-m"><b className="text-[0.9375rem]">{col}</b><span className="lrow-s">{t(key)}</span></span>
            </div>
          ))}
        </section>
        <p className="small muted">{t('lib.col.more')}</p>
      </Sheet>

      {busy && !preview && <p className="small muted px-1 mb-3">{t('common.loading')}</p>}

      {diary && (
        <section className="card" aria-labelledby="imp-h">
          <h2 id="imp-h" className="h-ic"><Icon name="checkCircle" />{t('import.found', { app: diary.appName })}</h2>
          {(diary.entries > 0 || diary.weights > 0 || !diary.foods) && (
            <p className="mt-1">
              {diary.entries || diary.weights
                ? t('import.summary', { n: diary.entries, days: diary.days, w: diary.weights, from: diary.from ? fmt.date(diary.from) : '–', to: diary.to ? fmt.date(diary.to) : '–' })
                : t('import.nothingNew')}
            </p>
          )}
          {diary.foods > 0 && <p className="small mt-1">{t('import.own', { n: diary.foods })}</p>}
          {diary.goalKg !== null && <p className="small mt-1">{t('import.goal', { kg: fmt.num(diary.goalKg, 1) })}</p>}
          {diary.duplicates > 0 && <p className="small muted mt-1">{t('import.duplicates', { n: diary.duplicates })}</p>}
          {left > 0 && <p className="small miss mt-1">{t('import.skipped', { n: left })}</p>}
          {diary.unreadable.length > 0 && <p className="small miss mt-1">{t('import.unreadable', { files: diary.unreadable.join(', ') })}</p>}
          {diary.sample.length > 0 && (
            <div className="sect-b !bg-surface-2 mt-3">
              {diary.sample.map((s, i) => (
                <div key={i} className="lrow">
                  <span className="lrow-m"><span className="lrow-t clamp2">{s.name}</span><span className="lrow-s">{fmt.date(s.date)} · {s.meal}</span></span>
                  <span className="lrow-v num">{s.energy !== undefined ? fmt.energyNum(s.energy) : '?'}</span>
                </div>
              ))}
            </div>
          )}
          {!preview?.library && (
            <button className="btn primary mt-4" disabled={busy || (!diary.entries && !diary.weights && !diary.foods)} onClick={() => void run()}>
              {busy ? t('common.loading') : t('import.go', { n: diary.entries + diary.weights + diary.foods })}
            </button>
          )}
        </section>
      )}

      {preview?.library && <LibraryPreview key={fileKey} fileKey={fileKey} plan={preview.library} unreadable={diary ? [] : preview.unreadable} extra={preview.entries + preview.weights + preview.foods} busy={busy} onImport={(c) => void run(c)} />}

      {!!runs.data?.items.length && (
        <Section title={t('import.past')} footer={t('import.undoHint')}>
          {runs.data.items.map((r) => (
            <div key={r.id} className="lrow">
              <span className="lrow-m">
                <span className="lrow-t">{r.app === 'library' ? t('lib.title') : (APP_NAMES[r.app] ?? r.app)} · {fmt.date(r.createdAt.slice(0, 10))}</span>
                <span className="lrow-s">{r.undoneAt ? t('import.wasUndone') : r.app === 'library' ? t('lib.run', { r: r.stats.recipes ?? 0, f: r.stats.foods ?? 0 }) : [t('import.runStats', { n: r.stats.entries, w: r.stats.weights }), r.stats.foods ? t('import.runFoods', { n: r.stats.foods }) : ''].filter(Boolean).join(', ')}</span>
              </span>
              {!r.undoneAt && (r.stats.entries > 0 || r.stats.weights > 0 || !!r.stats.foods || !!r.stats.recipes) && <button className="btn danger xs" onClick={() => void undo(r.id)}>{t('common.undo')}</button>}
            </div>
          ))}
        </Section>
      )}
    </>
  )
}
