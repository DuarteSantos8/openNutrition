'use client'
// Contribute a missing product from its nutrition label. Empty fields stay unknown.
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { takenUp, useResumed, useUnsaved } from '@/lib/client/unsaved'
import { defaultMeal } from '@/components/AddSheet'
import { FoodSheet, sheetFoodFromFood, type SheetFood } from '@/components/FoodSheet'
import Icon from '@/components/Icon'
import { Header, NumberInput, Segmented, toast, errorText } from '@/components/ui'
import { api, ApiError, invalidate, useApi } from '@/lib/client/api'
import { goBack, localISO } from '@/lib/client/format'
import type { Food } from '@/lib/client/types'
import type { MessageKey } from '@/i18n'
import { fromForm, keepServings, macroKcal, reshow, toForm, type View } from '@/lib/client/productForm'
import { SODIUM_TO_SALT } from '@/lib/nutrients/units'

// EU labels state salt; we store sodium (salt / 2.5).
const FIELDS: { key: string; unit: string }[] = [
  { key: 'energy', unit: 'kcal' },
  { key: 'fat', unit: 'g' },
  { key: 'saturated_fat', unit: 'g' },
  { key: 'carbohydrate', unit: 'g' },
  { key: 'sugars', unit: 'g' },
  { key: 'fibre', unit: 'g' },
  { key: 'protein', unit: 'g' },
  { key: 'salt', unit: 'g' },
  { key: 'alcohol', unit: 'g' },
]

/** What is kept when the form is left without saving (lib/client/unsaved.ts). */
interface Draft { name: string; brand: string; barcode: string; basis: 'g' | 'ml'; per: '100' | 'serving'; vals: Record<string, number | null>; servingLabel: string; servingSize: number | null; pkg: number | null }

export default function ContributePage() {
  const query = useSearchParams().toString()
  const path = usePathname() + (query ? `?${query}` : '')
  return <ProductForm key={useResumed(path)} path={path} />
}

function ProductForm({ path }: { path: string }) {
  const { t, fmt, user } = useApp()
  const router = useRouter()
  const params = useSearchParams()
  const date = params.get('date') ?? localISO()
  const meal = params.get('meal') ?? defaultMeal(user.settings.mealSlots)
  const [back] = useState(() => takenUp<Draft>(path))
  const [name, setName] = useState(back?.name ?? params.get('name') ?? '')
  const [brand, setBrand] = useState(back?.brand ?? '')
  const [barcode, setBarcode] = useState(back?.barcode ?? params.get('barcode') ?? '')
  const [basis, setBasis] = useState<'g' | 'ml'>(back?.basis ?? 'g')
  // labels often only state values for one serving (30 g): typed as printed, turned into per 100 on save
  const [per, setPer] = useState<'100' | 'serving'>(back?.per ?? '100')
  const [vals, setVals] = useState<Record<string, number | null>>(back?.vals ?? {})
  const [servingLabel, setServingLabel] = useState(back?.servingLabel ?? '')
  const [servingSize, setSize] = useState<number | null>(back?.servingSize ?? null)
  // the size the numbers were last shown for, while the field is being emptied and typed anew
  const lastSize = useRef<number | null>(back?.servingSize ?? null)
  const [pkg, setPkg] = useState<number | null>(back?.pkg ?? null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [created, setCreated] = useState<SheetFood | null>(null)
  // ?edit=<id>: the same form, filled with a product you added (Discord: "delete or edit custom foods")
  const editId = params.get('edit')
  // ?copy=<id>: filled with a catalogue food (say a scan with gaps), saved as a new product of your own
  const copyId = editId ? null : params.get('copy')
  const fromId = editId ?? copyId
  const existing = useApi<{ food: Food }>(fromId ? `/api/v1/foods/${fromId}` : null)
  const [filled, setFilled] = useState(!fromId || !!back)
  // something was typed or read from a photo: worth offering back when the page is left
  const [touched, setTouched] = useState(!!back)
  const unsaved = useUnsaved<Draft>(path, touched && filled ? { name, brand, barcode, basis, per, vals, servingLabel, servingSize, pkg } : null)
  useEffect(() => {
    const f = existing.data?.food
    if (!f || filled) return
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the form is filled once, after the load
    setFilled(true)
    setName(f.name)
    setBrand(f.brand ?? '')
    setBarcode(f.barcode ?? '')
    if (f.basisUnit === 'g' || f.basisUnit === 'ml') setBasis(f.basisUnit)
    setVals(toForm(f.nutrients, { kj: user.energyUnit === 'kj', basis: f.basisUnit === 'ml' ? 'ml' : 'g' }))
    const s = f.servings?.[0]
    if (s && s.unit !== 'serving') {
      setServingLabel(s.label)
      lastSize.current = s.quantity
      setSize(s.quantity)
    }
    setPkg(f.packageQuantity ?? null)
  }, [existing.data, filled, user.energyUnit])
  async function remove() {
    if (!editId || !window.confirm(t('common.confirmDelete'))) return
    setBusy(true)
    try {
      await api(`/api/v1/foods/${editId}`, { method: 'DELETE' })
      unsaved.done()
      invalidate('/api/v1/foods', '/api/v1/favourites')
      toast(t('common.deleted'))
      // opened straight from a link there may be nothing to go back to: then Foods
      goBack(router, '/foods')
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  }
  // read the label from a photo: the model copies the table, the person checks it
  const ai = useApi<{ enabled: boolean; consentRequired: boolean }>('/api/v1/ai/status')
  const [reading, setReading] = useState(false)
  const [readOk, setReadOk] = useState<null | { fromServing: boolean; needWeight?: boolean }>(null)
  const kj = user.energyUnit === 'kj'
  const view: View = { kj, basis, serving: per === 'serving' ? servingSize : null }
  const setServingSize = (v: number | null) => {
    const from = existing.data?.food
    if (v && from && per === 'serving' && lastSize.current) {
      // only the size corrected, no number typed: the numbers are the product's, so they follow
      const was = toForm(from.nutrients, { kj, basis, serving: lastSize.current })
      if (FIELDS.every((f) => (vals[f.key] ?? null) === was[f.key])) setVals(toForm(from.nutrients, { kj, basis, serving: v }))
    }
    if (v) lastSize.current = v
    setSize(v)
  }
  async function readLabel(file: File) {
    setReading(true)
    setError(null)
    try {
      const form = new FormData()
      form.append('photo', file)
      const { label } = await api<{ label: { name: string | null; brand: string | null; basisUnit: 'g' | 'ml'; nutrients: Record<string, number>; servingSize: number | null; convertedFromServing: boolean; perServing?: boolean } }>('/api/v1/ai/label', { form })
      const n = label.nutrients
      const next: Record<string, number | null> = {}
      for (const f of FIELDS) {
        const v = f.key === 'salt' ? (n.sodium !== undefined ? (n.sodium * SODIUM_TO_SALT) / 1000 : undefined) : f.key === 'energy' && n.energy !== undefined && kj ? n.energy * 4.184 : n[f.key]
        next[f.key] = v === undefined ? null : Math.round(v * 10) / 10
      }
      // a label rarely repeats the alcohol in its table: what was typed stays
      // (in g it was per 100, which a label for one serving of unknown weight can not tell)
      setVals((s) => ({ ...next, alcohol: label.perServing && label.basisUnit === 'g' ? null : (reshow(s, view, { kj, basis: label.basisUnit }).alcohol ?? null) }))
      // values per serving without a printed weight: the form asks for the weight
      setPer(label.perServing ? 'serving' : '100')
      setBasis(label.basisUnit)
      if (!name.trim() && label.name) setName(label.name)
      if (!brand.trim() && label.brand) setBrand(label.brand)
      if (label.servingSize && !servingSize) setServingSize(label.servingSize)
      setTouched(true)
      setReadOk({ fromServing: label.convertedFromServing, needWeight: !!label.perServing })
    } catch (e) {
      setError((e as ApiError).message)
    } finally {
      setReading(false)
    }
  }
  // no energy typed yet, but all three macros: offered with one tap, never filled in unasked (#116)
  const fromMacros = vals.energy == null && (per === '100' || servingSize) ? macroKcal(vals, view) : null

  /** On an empty form the switch says what the packet prints; on a saved product its numbers are known, so they follow. */
  function changePer(next: '100' | 'serving') {
    const serving = servingSize ?? lastSize.current
    if (next !== per && fromId && serving) {
      const now: View = { kj, basis, serving: next === 'serving' ? serving : null }
      setVals((s) => reshow(s, { ...now, serving: next === 'serving' ? null : serving }, now, existing.data?.food))
    }
    setPer(next)
  }

  /** g or ml: alcohol changes between grams and "% vol", everything else is read off the label. */
  function changeBasis(next: 'g' | 'ml') {
    if (next === basis) return
    const serving = per === 'serving' ? (servingSize ?? lastSize.current) : null
    setVals((s) =>
      // for one serving of a size nobody said, grams and a share have nothing to do with each other
      per === 'serving' && !serving ? { ...s, alcohol: null } : reshow(s, { kj, basis, serving }, { kj, basis: next, serving }, existing.data?.food),
    )
    setBasis(next)
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    // a name for a portion of no size would be dropped without a word
    if (servingLabel.trim() && !servingSize) {
      setError(t('contribute.servingNoSize', { name: servingLabel.trim() }))
      document.getElementById(per === 'serving' ? 'c-ss1' : 'c-ss')?.focus()
      return
    }
    setBusy(true)
    unsaved.start()
    setError(null)
    // what the form does not show (vitamins, further portions) stays as it was
    const from = existing.data?.food ?? null
    const nutrients = fromForm(vals, { ...view, from })
    try {
      const r = await api<{ food: Food }>(editId ? `/api/v1/foods/${editId}` : '/api/v1/foods', {
        method: editId ? 'PUT' : 'POST',
        body: {
          name: name.trim(),
          brand: brand.trim() || null,
          barcode: barcode.trim() || null,
          basisUnit: basis,
          nutrients,
          servings: keepServings(servingSize ? { label: servingLabel.trim() || t('food.servingLabel'), quantity: servingSize, unit: basis } : null, from, basis),
          density: from?.density ?? null,
          category: from?.category ?? null,
          packageQuantity: pkg,
          ...(copyId ? { copyOf: copyId } : {}),
        },
      })
      unsaved.done()
      if (editId) {
        invalidate('/api/v1/foods', '/api/v1/favourites')
        toast(t('common.saved'))
        if (unsaved.here()) goBack(router, '/foods')
      } else setCreated(sheetFoodFromFood(r.food))
    } catch (err) {
      const ae = err as ApiError
      setError(ae.code === 'barcode_exists' ? t('contribute.exists') : ae.code === 'invalid_barcode' ? t('scan.invalid') : ae.offline ? t('common.offline') : errorText(ae, t, user.locale))
      unsaved.failed()
    } finally {
      unsaved.end()
      setBusy(false)
    }
  }

  return (
    <>
      <Header title={editId ? t('contribute.editTitle') : copyId ? t('contribute.copyTitle') : t('contribute.title')} back={{ label: t('common.back'), to: '/' }} />
      <p className="small muted mb-4">{copyId ? t('contribute.copyHint') : t('contribute.hint')}</p>
      {ai.data?.enabled && !ai.data.consentRequired && (
        <section className="card">
          <label className="btn tinted">
            <Icon name="camera" /> {reading ? t('label.reading') : t('label.read')}
            <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={reading} data-testid="label-input" onChange={(e) => e.target.files?.[0] && void readLabel(e.target.files[0])} />
          </label>
          <p className="small muted mt-2">{reading ? t('label.readingHint') : t('label.hint')}</p>
          {readOk && <div className="banner info mt-2"><Icon name="info" /><span>{readOk.needWeight ? t('label.needWeight') : readOk.fromServing ? t('label.checkServing') : t('label.check')}</span></div>}
        </section>
      )}
      <form onSubmit={submit} onInput={() => setTouched(true)}>
        <div className="card">
          <label className="lbl" htmlFor="c-name">{t('common.name')}</label>
          <input id="c-name" className="field on2 mb-3" value={name} onChange={(e) => setName(e.target.value)} required />
          <div className="form-grid">
            <div>
              <label className="lbl" htmlFor="c-brand">{t('common.brand')}</label>
              <input id="c-brand" className="field on2" value={brand} onChange={(e) => setBrand(e.target.value)} />
            </div>
            <div>
              <label className="lbl" htmlFor="c-bc">{t('supp.barcode')}</label>
              <input id="c-bc" className="field on2" inputMode="numeric" value={barcode} onChange={(e) => setBarcode(e.target.value.replace(/[^\d]/g, ''))} />
            </div>
          </div>
        </div>
        <div className="card">
          <h2 className="flex items-center justify-between gap-3">
            <span>{t('contribute.basis')}</span>
            <span style={{ width: 200 }}>
              <Segmented label={t('contribute.basis')} value={per} onChange={changePer} options={[{ value: '100', label: `100 ${basis}` }, ...(!fromId || servingSize ? [{ value: 'serving' as const, label: t('contribute.perServing') }] : [])]} />
            </span>
          </h2>
          <div className="flex items-center justify-between gap-3 mb-3">
            <span className="small muted">{t('contribute.unit')}</span>
            <span style={{ width: 120 }}>
              <Segmented label={t('contribute.unit')} value={basis} onChange={changeBasis} options={[{ value: 'g', label: 'g' }, { value: 'ml', label: 'ml' }]} />
            </span>
          </div>
          {per === 'serving' && (
            <div className="mb-3">
              <label className="lbl" htmlFor="c-ss1">{t('contribute.servingSize')} ({basis})</label>
              <NumberInput id="c-ss1" className="field on2" value={servingSize} onChange={setServingSize} />
              <p className="small muted mt-1">{t('contribute.perServingHint')}</p>
            </div>
          )}
          <div className="form-grid">
            {FIELDS.filter((f) => f.key !== 'alcohol' || basis === 'ml' || vals.alcohol != null).map((f) => (
              <div key={f.key}>
                <label className="lbl" htmlFor={'c-' + f.key}>
                  {t(`nutrient.${f.key}` as MessageKey)} ({f.key === 'energy' && kj ? 'kJ' : f.key === 'alcohol' && basis === 'ml' ? '% vol' : f.unit})
                </label>
                <NumberInput id={'c-' + f.key} className="field on2" value={vals[f.key] ?? null} onChange={(v) => setVals((s) => ({ ...s, [f.key]: v }))} placeholder={t('common.unknown')} />
              </div>
            ))}
          </div>
          {!!fromMacros && (
            <button type="button" className="btn tinted mt-3" onClick={() => setVals((s) => ({ ...s, energy: kj ? Math.round(fromMacros * 4.184) : fromMacros }))}>
              <Icon name="flame" /> {t('supp.energyFromMacros', { kcal: fmt.energy(fromMacros) })}
            </button>
          )}
        </div>
        <div className="card">
          <div className="form-grid">
            <div>
              <label className="lbl" htmlFor="c-sl">{t('contribute.servingLabel')}</label>
              <input id="c-sl" className="field on2" value={servingLabel} onChange={(e) => setServingLabel(e.target.value)} placeholder={t('food.servingLabel')} />
            </div>
            <div>
              <label className="lbl" htmlFor="c-ss">{t('contribute.servingSize')} ({basis})</label>
              <NumberInput id="c-ss" className="field on2" value={servingSize} onChange={setServingSize} placeholder={t('common.optional')} />
            </div>
            <div>
              <label className="lbl" htmlFor="c-pkg">{t('contribute.packageSize')} ({basis})</label>
              <NumberInput id="c-pkg" className="field on2" value={pkg} onChange={setPkg} placeholder={t('common.optional')} />
            </div>
          </div>
        </div>
        {error && <div className="banner bad" role="alert"><Icon name="warning" /><span>{error}</span></div>}
        <p className="small muted mb-3">{t('contribute.review')}{editId ? ` ${t('contribute.editKeeps')}` : ''}</p>
        <button className="btn primary" disabled={busy || !name.trim() || vals.energy === null || vals.energy === undefined || (per === 'serving' && !servingSize) || !filled || (!!fromId && !existing.data)}>{busy ? t('common.loading') : t('contribute.submit')}</button>
      </form>
      {editId && <button className="btn danger mt-2" onClick={remove} disabled={busy || !filled}><Icon name="trash" /> {t('common.delete')}</button>}
      <FoodSheet open={!!created} onClose={() => { setCreated(null); router.back() }} food={created} date={date} meal={meal} sourceKind={barcode ? 'barcode' : 'search'} />
    </>
  )
}
