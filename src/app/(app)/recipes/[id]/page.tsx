'use client'
// Recipe editor. Nutrition is computed from the ingredients (live here with the same engine
// the server uses), never typed in.
import { takenUp, useResumed, useUnsaved } from '@/lib/client/unsaved'
import { uuid } from '@/lib/client/uuid'
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useCallback, useMemo, useRef, useState } from 'react'
import { tourOpen } from '@/lib/client/tour'
import { reducedMotion } from '@/lib/client/display'
import { useApp } from '@/components/AppProvider'
import { FoodPicker } from '@/components/FoodPicker'
import { TagField, useKnownTags } from '@/components/TagField'
import { NutrientRows } from '@/components/NutrientRows'
import Icon from '@/components/Icon'
import { Macros } from '@/components/Macros'
import { ErrorBox, Header, NumberInput, Skeleton, toast, errorText } from '@/components/ui'
import { defaultAmount, unitOptions } from '@/components/units'
import { sheetFoodFromFood } from '@/components/FoodSheet'
import { RecipePhoto, type SavedPhoto } from '@/components/RecipePhoto'
import { api, ApiError, invalidate, useApi } from '@/lib/client/api'
import { shrinkPhoto } from '@/lib/client/shrink'
import { computeRecipe, nutrientsFor, type NutritionBasis } from '@/lib/nutrients/calc'
import { CORE_CODES } from '@/lib/nutrients/registry'
import { addTags } from '@/lib/tags'
import type { Day, Food } from '@/lib/client/types'
import { Switch } from '@/components/ui'

interface Ing {
  key: string
  foodId: string
  name: string
  brand: string | null
  basis: NutritionBasis
  amount: number | null
  unit: string
  /** the recipe page's own words for it, when imported from a link */
  line?: string
  /** what was searched for it then */
  query?: string
  /** the diary entry it came from, when made from a meal */
  entryId?: string
}

/** A line still without a food. One from a copy also remembers how much of it there was. */
interface Unplaced {
  line: string
  query: string
  amount?: number
  unit?: string
  /** the saved ingredient behind it: until a food is picked it stays in the recipe with the values it had */
  keep?: string
  basis?: NutritionBasis
}

interface RecipeDto {
  id: string
  name: string
  servings: number
  cookedWeightG: number | null
  notes: string | null
  tags?: string[]
  photoId?: string | null
  ingredients: { id: string; foodId: string | null; amount: number; unit: string; name: string; brand: string | null; snapshot: { basisUnit: 'g' | 'ml' | 'serving'; nutrients: Food['nutrients']; flags: Food['nutrientFlags']; density: number | null; servings: Food['servings']; defaultServingId: string | null; packageQuantity: { quantity: number; unit: 'g' | 'ml' } | null } }[]
}

export default function RecipePage() {
  const params = useParams<{ id: string }>()
  const pathname = usePathname()
  // the on-phone build exports one page for every recipe ("_"): the id is in the address then
  const id = params.id === '_' ? (pathname.split('/').filter(Boolean).pop() ?? '_') : params.id
  const isNew = id === 'new'
  const { t } = useApp()
  const r = useApi<{ recipe: RecipeDto }>(isNew ? null : `/api/v1/recipes/${id}`)
  // "Make a recipe" from a meal (#53): /recipes/new?from=<date>&meal=<slot> starts with its foods
  const sp = useSearchParams()
  const query = sp.toString()
  const again = useResumed(pathname + (query ? `?${query}` : ''))
  const from = isNew && /^\d{4}-\d{2}-\d{2}$/.test(sp.get('from') ?? '') ? { date: sp.get('from')!, meal: sp.get('meal') ?? '' } : null
  const day = useApi<Day>(from ? `/api/v1/diary/${from.date}` : null)
  // "Duplicate" on a recipe: /recipes/new?copy=<id> starts as a copy of it, saved only when saved
  const copyId = isNew && /^[0-9a-f-]{36}$/i.test(sp.get('copy') ?? '') ? sp.get('copy') : null
  const orig = useApi<{ recipe: RecipeDto }>(copyId ? `/api/v1/recipes/${copyId}` : null)
  if (!isNew && r.error) return <ErrorBox error={r.error} onRetry={r.reload} t={t} />
  if (!isNew && !r.data) return <Skeleton h={300} />
  if (copyId && orig.error) return <ErrorBox error={orig.error} onRetry={orig.reload} t={t} />
  if (copyId && !orig.data) return <Skeleton h={300} />
  if (from && day.error) return <ErrorBox error={day.error} onRetry={day.reload} t={t} />
  if (from && !day.data) return <Skeleton h={300} />
  const meal = from ? day.data?.meals.find((m) => m.id === from.meal) : undefined
  return <Editor key={id + (meal ? meal.id : '') + (copyId ?? '') + (again ? `#${again}` : '')} recipe={r.data?.recipe ?? null} copyOf={orig.data?.recipe ?? null} meal={meal && from ? { date: from.date, id: meal.id, name: meal.name, entries: meal.entries.filter((e) => !e.pending) } : null} />
}

/** What is kept when the page is left without saving (lib/client/unsaved.ts). */
interface Draft { saved: string; name: string; servings: number | null; cooked: number | null; ings: Ing[]; tags: string[]; tagDraft: string; link: string; unplaced: Unplaced[]; notes: string | null; replace: boolean; photo: Photo | null; made: { current: string | null } }

/** The photo in the form: the saved one, or one just picked, which goes to the server with Save. */
type Photo = SavedPhoto | { id: string; picked: Blob }

type FromMeal = { date: string; id: string; name: string; entries: Day['meals'][number]['entries'] }

function Editor({ recipe, copyOf = null, meal }: { recipe: RecipeDto | null; copyOf?: RecipeDto | null; meal?: FromMeal | null }) {
  const { t, fmt, user } = useApp()
  const router = useRouter()
  const imperial = user.unitSystem === 'imperial'
  // from a meal: its foods (a quick entry or a recipe has no food behind it and stays out), one portion
  const fromFoods = meal?.entries.filter((e) => e.foodId) ?? []
  const pathname = usePathname()
  const query = useSearchParams().toString()
  const path = pathname + (query ? `?${query}` : '')
  const [back] = useState(() => takenUp<Draft>(path))
  const [replace, setReplace] = useState(back?.replace ?? true)
  // a copy starts from the recipe it copies; the original is not touched until then, and not after
  const base = recipe ?? copyOf
  const [name, setName] = useState(back ? back.name : recipe ? recipe.name : copyOf ? t('recipe.copyName', { name: copyOf.name.slice(0, 120 - t('recipe.copyName', { name: '' }).length).replace(/[\uD800-\uDBFF]$/, '') }) : (meal?.name ?? ''))
  const [servings, setServings] = useState<number | null>(back ? back.servings : base?.servings ?? (meal ? 1 : 2))
  const [cooked, setCooked] = useState<number | null>(back ? back.cooked : (base?.cookedWeightG ?? null))
  const [ings, setIngs] = useState<Ing[]>(
    () =>
      back?.ings ??
      base?.ingredients
        .filter((i) => i.foodId)
        .map((i) => ({ key: copyOf ? uuid() : i.id, foodId: i.foodId!, name: i.name, brand: i.brand, basis: { ...i.snapshot }, amount: i.amount, unit: i.unit })) ??
      fromFoods.map((e) => ({ key: e.id, foodId: e.foodId!, name: e.name, brand: e.brand, basis: { ...e.snapshot, flags: e.snapshot.flags }, amount: e.amount, unit: e.unit, entryId: e.id })),
  )
  const [tags, setTags] = useState<string[]>(back?.tags ?? base?.tags ?? [])
  const [tagDraft, setTagDraft] = useState(back?.tagDraft ?? '')
  const knownTags = useKnownTags()
  const [picking, setPicking] = useState(false)
  // the ingredient just picked comes into view with its amount and the button for the next one
  const [fresh, setFresh] = useState('')
  const show = useCallback((el: HTMLElement | null) => {
    if (el) requestAnimationFrame(() => el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' }))
  }, [])
  const [busy, setBusy] = useState(false)
  // a recipe link: lines we could not match wait here until a food is picked for them
  const [link, setLink] = useState(back?.link ?? '')
  // an ingredient whose food has since been deleted waits there too: it must not drop out unseen on save
  const [unplaced, setUnplaced] = useState<Unplaced[]>(() =>
    back?.unplaced ?? (base?.ingredients ?? []).filter((i) => !i.foodId).map((i) => ({ line: `${i.amount} ${unitOptions({ ...i.snapshot }, t, imperial).find((u) => u.value === i.unit)?.label ?? i.unit} ${i.name}`, query: i.name, amount: i.amount, unit: i.unit, keep: i.id, basis: { ...i.snapshot } })),
  )
  const [placing, setPlacing] = useState<Unplaced | null>(null)
  // the ingredient that gets another food, in its place and with its amount
  const [swapping, setSwapping] = useState<Ing | null>(null)
  const kept = unplaced.filter((u) => u.keep)
  const [photo, setPhoto] = useState<Photo | null>(back ? back.photo : base?.photoId ? { recipeId: base.id, id: base.photoId } : null)
  // picked, and still being made smaller: Save waits for it
  const [reading, setReading] = useState(false)
  // the recipe that was saved without its photo (the connection went): the next Save goes to that one, not to a second
  // (the draft holds the ref itself: the answer may come after the page was left)
  const made = useRef<string | null>(back?.made.current ?? null)
  const [notes, setNotes] = useState<string | null>(back ? back.notes : ((recipe ?? copyOf)?.notes ?? null))

  async function importLink() {
    setBusy(true)
    try {
      const r = await api<{ name: string; servings: number | null; url: string | null; ingredients: { line: string; query: string; food: Food | null; amount: number | null; unit: string }[] }>('/api/v1/recipes/import', { body: /^https?:\/\//i.test(link.trim()) ? { url: link.trim() } : { text: link } })
      if (!name.trim()) setName(r.name)
      if (r.servings) setServings(r.servings)
      if (r.url) setNotes((n) => (n?.includes(r.url!) ? n : [n?.trim().slice(0, 3999 - r.url!.length), r.url].filter(Boolean).join('\n')))
      const matched = r.ingredients.filter((i) => i.food)
      setIngs((s) => [...s, ...matched.map((i) => ({ key: uuid(), foodId: i.food!.id, name: i.food!.name, brand: i.food!.brand, basis: sheetFoodFromFood(i.food!).basis, amount: i.amount, unit: i.unit, line: i.line, query: i.query }))])
      setUnplaced(r.ingredients.filter((i) => !i.food).map((i) => ({ line: i.line, query: i.query })))
      setLink('')
      toast(t('recipe.imported', { n: matched.length, of: r.ingredients.length }))
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  }

  const calc = useMemo(() => {
    const valid = [...ings.filter((i) => i.amount), ...unplaced.filter((u) => u.keep).map((u) => ({ basis: u.basis!, amount: u.amount!, unit: u.unit! }))]
    if (!valid.length || !servings) return null
    try {
      return computeRecipe(valid.map((i) => ({ food: i.basis, quantity: { amount: i.amount!, unit: i.unit } })), { servings, cookedWeightG: cooked })
    } catch (e) {
      return { error: (e as Error).message }
    }
  }, [ings, unplaced, servings, cooked])

  /** what one ingredient brings, as amounts are typed (#144) */
  const partOf = (i: Ing) => {
    try {
      return i.amount ? nutrientsFor(i.basis, { amount: i.amount, unit: i.unit }).nutrients : null
    } catch {
      return null
    }
  }

  /** The old quantity for another food. A "scoop" or a "pack" of the old food is no measure of the new one: its weight is. */
  function sameQuantity(u: { amount?: number | null; unit?: string; basis?: NutritionBasis }, basis: NutritionBasis): { amount: number; unit: string } | null {
    const has = (unit: string) => unitOptions(basis, t, imperial).some((o) => o.value === unit)
    if (!/^(serving|package)/.test(u.unit!)) return has(u.unit!) ? { amount: u.amount!, unit: u.unit! } : null
    try {
      const w = u.basis && nutrientsFor(u.basis, { amount: u.amount!, unit: u.unit! }).equivalent
      return w && has(w.unit) ? { amount: Math.round(w.quantity * 10) / 10, unit: w.unit } : null
    } catch {
      return null
    }
  }

  function add(f: Food) {
    const basis = sheetFoodFromFood(f).basis
    const d = defaultAmount(basis, imperial)
    let q: { amount: number | null; unit: string } = { amount: d.unit.startsWith('serving') ? 1 : d.amount, unit: d.unit }
    // the replacement takes the old quantity; if it has no such unit, the amount is asked for rather than guessed
    if (placing?.amount) q = sameQuantity(placing, basis) ?? { amount: null, unit: d.unit }
    if (swapping) {
      // what the old food had no amount for is filled in like for a new one, unless the recipe's own line asks for it
      if (swapping.amount) q = sameQuantity(swapping, basis) ?? { amount: null, unit: d.unit }
      else if (swapping.line) q = { amount: null, unit: d.unit }
      setIngs((s) => s.map((x) => (x.key === swapping.key ? { ...x, foodId: f.id, name: f.name, brand: f.brand, basis, ...q } : x)))
      setPicking(false)
      setSwapping(null)
      return
    }
    const key = uuid()
    setFresh(key)
    setIngs((s) => [...s, { key, foodId: f.id, name: f.name, brand: f.brand, basis, ...q, line: placing?.line }])
    if (placing) setUnplaced((u) => u.filter((x) => x !== placing))
    setPicking(false)
    setPlacing(null)
  }

  // what the form holds: a saved recipe shows Save as soon as that is something else
  const now = JSON.stringify([name.trim(), servings, cooked, tags, tagDraft.trim(), notes?.trim() || null, ings.map((i) => [i.key, i.foodId, i.amount, i.unit]), unplaced.length, photo?.id ?? null])
  // half saved, nobody knows for sure what the server has: that is never "nothing changed"
  const [saved, setSaved] = useState(back?.made.current ? '' : (back?.saved ?? now))
  const unsaved = useUnsaved<Draft>(path, now === saved ? null : { saved, name, servings, cooked, ings, tags, tagDraft, link, unplaced, notes, replace, photo, made })
  const canSave = !busy && !reading && !!name.trim() && !!servings && (ings.some((i) => i.amount) || kept.length > 0)

  // what a save would leave out: it is said, with the way there, instead of missing later
  const left = ings.filter((i) => !i.amount)
  const lost = unplaced.filter((u) => !u.keep)
  function goToOpen() {
    const el = document.getElementById(left.length ? `ing-${left[0].key}` : 'ing-unplaced')
    show(el)
    // on a phone the keyboard opens with it, so the next thing to do is typing
    el?.querySelector('input')?.focus({ preventScroll: true })
  }

  async function pickPhoto(file: File | undefined) {
    if (!file) return
    setReading(true)
    try {
      setPhoto({ id: uuid(), picked: await shrinkPhoto(file) })
    } catch {
      toast(t('recipe.photoType'), true)
    } finally {
      setReading(false)
    }
  }

  /** What the form says about the photo, once the recipe itself is saved. */
  async function savePhoto(id: string) {
    if (photo && 'picked' in photo) {
      const form = new FormData()
      form.append('photo', photo.picked, 'photo.jpg')
      await api(`/api/v1/recipes/${id}/photo`, { method: 'PUT', form })
    } else if (!photo && (recipe?.photoId || made.current)) await api(`/api/v1/recipes/${id}/photo`, { method: 'DELETE' })
  }

  async function save() {
    if (!servings) return
    setBusy(true)
    unsaved.start()
    // made from a meal, the recipe takes the place of the foods still in it (one removed here keeps its entry)
    const swap = meal && replace && !made.current ? ings.filter((i) => i.amount && i.entryId).map((i) => i.entryId!) : []
    const body = { name: name.trim(), servings, cookedWeightG: cooked, tags: addTags(tags, tagDraft, knownTags), notes: notes?.trim() || null, keep: kept.map((u) => u.keep!), ingredients: ings.filter((i) => i.amount).map((i) => ({ foodId: i.foodId, amount: i.amount!, unit: i.unit })), ...(meal && swap.length ? { replace: { date: meal.date, mealSlot: meal.id, entryIds: swap } } : {}), ...(copyOf && photo && 'recipeId' in photo ? { photoFrom: copyOf.id } : {}) }
    let id = recipe?.id ?? made.current
    let stored = false
    try {
      if (id)
        await api(`/api/v1/recipes/${id}`, { method: 'PUT', body }).catch((e) => {
          // the half saved one was deleted in the meantime: a new one then
          if (recipe || !(e instanceof ApiError) || e.status !== 404) throw e
          id = null
        })
      id ??= (await api<{ recipe: { id: string } }>('/api/v1/recipes', { body })).recipe.id
      made.current = id
      stored = true
      await savePhoto(id)
      unsaved.done()
      invalidate('/api/v1/recipes')
      if (swap.length) invalidate('/api/v1/diary', '/api/v1/analytics/')
      toast(swap.length ? t('recipe.fromMealDone', { meal: meal!.name }) : t('common.saved'))
      // its tutorial has one more card, and goes on to the list from there
      if (unsaved.here() && !tourOpen()) router.back()
    } catch (e) {
      if (stored) {
        setSaved('')
        invalidate('/api/v1/recipes')
        if (swap.length) invalidate('/api/v1/diary', '/api/v1/analytics/')
      }
      toast(stored ? `${t('recipe.photoNotSaved')} ${errorText(e, t)}` : errorText(e, t), true)
      unsaved.failed()
    } finally {
      unsaved.end()
      setBusy(false)
    }
  }

  async function remove() {
    if (!recipe || !confirm(t('common.confirmDelete'))) return
    await api(`/api/v1/recipes/${recipe.id}`, { method: 'DELETE' })
    unsaved.done()
    invalidate('/api/v1/recipes')
    toast(t('recipe.deleted'))
    router.back()
  }

  // the page a recipe was taken from is kept in its notes
  const page = notes?.match(/https?:\/\/[^\s<>"]+/i)?.[0].replace(/[.,;:!?)\]]+$/, '')

  return (
    <>
      <Header title={recipe ? recipe.name : t('recipe.new')} back={{ label: t('common.back'), to: '/' }} />
      {recipe && calc && !('error' in calc) && (
        <p className="small muted -mt-2 mb-3 flex flex-wrap items-baseline gap-x-2">{t('recipe.perPortion')} <Macros n={calc.perServing} lead={<b className="font-semibold">{calc.perServing.energy !== undefined ? fmt.energy(calc.perServing.energy) : '?'}</b>} /></p>
      )}
      {photo && <RecipePhoto className="recipe-photo" photo={'picked' in photo ? photo.picked : photo} alt={t('recipe.photoOf', { name: name.trim() || t('recipe.new') })} />}
      <div className="card">
        <label className="lbl" htmlFor="r-name">{t('recipe.name')}</label>
        <input id="r-name" data-tour="recipe-name" className="field on2 mb-3" value={name} onChange={(e) => setName(e.target.value)} />
        <div data-tour="recipe-servings">
          <label className="lbl" htmlFor="r-serv">{t('recipe.servings')}</label>
          <NumberInput id="r-serv" className="field on2" value={servings} onChange={setServings} />
        </div>
      </div>

      {meal && (
        <section className="sect">
          <div className="sect-b">
            <div className="lrow">
              <span className="lrow-m"><span className="lrow-t">{t('recipe.fromMealSwap', { meal: meal.name })}</span><span className="lrow-s">{t(replace ? 'recipe.fromMealSwapOn' : 'recipe.fromMealSwapOff')}</span></span>
              <Switch checked={replace} onChange={setReplace} label={t('recipe.fromMealSwap', { meal: meal.name })} />
            </div>
          </div>
          {meal.entries.length > fromFoods.length && <div className="sect-f">{t('recipe.fromMealLeft')}</div>}
        </section>
      )}

      {!recipe && !meal && (
        <section className="card" data-tour="recipe-link">
          <label className="lbl" htmlFor="r-link">{t('recipe.fromLink')}</label>
          <div className="flex gap-2">
            <textarea id="r-link" className="field on2 flex-1 min-w-0" rows={link.includes('\n') ? 5 : 1} placeholder={t('recipe.linkOrList')} value={link} onChange={(e) => setLink(e.target.value)} />
            <button className="btn tinted !w-auto px-4" disabled={busy || link.trim().length < 2} onClick={() => void importLink()}>{busy ? '…' : /^https?:\/\//i.test(link.trim()) || !link.trim() ? t('recipe.fetch') : t('recipe.match')}</button>
          </div>
          <p className="small muted mt-2">{t('recipe.fromLinkHint')}</p>
        </section>
      )}

      <div className="sec-t"><span>{t('recipe.ingredients')}</span></div>
      <section className="sect-b mb-3">
        {ings.map((i) => {
          const part = partOf(i)
          return (
          <div key={i.key} id={`ing-${i.key}`} className="lrow flex-wrap" data-tour="recipe-ing" ref={i.key === fresh ? show : undefined}>
            <div className="flex items-start gap-2 w-full">
            <span className="lrow-m">
              <span className="lrow-t clamp2">{i.name}</span>
              {(i.brand || i.line) && <span className="lrow-s truncate">{[i.line ? `“${i.line}”` : null, i.brand].filter(Boolean).join(' · ')}</span>}
              {!i.amount && <span className="lrow-s miss">{t('recipe.setAmount')}</span>}
              {part && <Macros n={part} lead={part.energy !== undefined ? fmt.energy(part.energy) : '?'} />}
            </span>
            <button className="iconbtn flex-none" onClick={() => { setSwapping(i); setPicking(true) }} aria-label={`${t('lib.pickOther')}: ${i.name}`}><Icon name="arrowsCycle" /></button>
            </div>
            <div className="flex gap-2 w-full items-center">
              <NumberInput className="field on2 !py-2" value={i.amount} onChange={(v) => setIngs((s) => s.map((x) => (x.key === i.key ? { ...x, amount: v } : x)))} ariaLabel={t('food.amount')} />
              <select className="field on2 !py-2" value={i.unit} aria-label={t('food.unit')} onChange={(e) => setIngs((s) => s.map((x) => (x.key === i.key ? { ...x, unit: e.target.value } : x)))}>
                {unitOptions(i.basis, t, imperial).map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
              </select>
              <button className="iconbtn flex-none" onClick={() => setIngs((s) => s.filter((x) => x.key !== i.key))} aria-label={t('common.delete')}><Icon name="trash" /></button>
            </div>
          </div>
          )
        })}
        <button className="lrow tap text-acc-ink" data-tour="recipe-add" onClick={() => setPicking(true)}><Icon name="plusCircle" /> <span className="lrow-t">{t('recipe.addIngredient')}</span></button>
      </section>
      {unplaced.length > 0 && (
        <>
          <div className="sec-t"><span>{t('recipe.unplaced')}</span></div>
          {kept.length > 0 && <p className="small muted mb-2">{t('recipe.foodGone')}</p>}
          <section className="sect-b mb-3">
            {unplaced.map((u) => (
              <div key={u.line} id={u.keep ? undefined : 'ing-unplaced'} className="lrow">
                <span className="lrow-m"><span className="lrow-t">{u.line}</span></span>
                <button className="btn tinted xs" onClick={() => { setPlacing(u); setPicking(true) }}>{t('recipe.find')}</button>
                <button className="iconbtn flex-none" onClick={() => setUnplaced((x) => x.filter((y) => y !== u))} aria-label={t('common.delete')}><Icon name="xmark" /></button>
              </div>
            ))}
          </section>
        </>
      )}

      <div className="card">
        <label className="lbl" htmlFor="r-notes">{t('recipe.notes')}</label>
        <textarea id="r-notes" className="field on2" maxLength={4000} rows={Math.min(12, Math.max(2, (notes ?? '').split('\n').length))} placeholder={t('recipe.notesHint')} value={notes ?? ''} onChange={(e) => setNotes(e.target.value)} />
        {page && <a className="btn plain sm !px-0 mt-1" href={page} target="_blank" rel="noopener noreferrer">{t('recipe.openPage')}</a>}
      </div>

      {/* what a recipe does fine without comes after what it is made of */}
      <div className="card" role="group" aria-labelledby="r-photo" aria-busy={reading}>
        <span className="lbl" id="r-photo">{t('recipe.photo')}</span>
        <div className="flex flex-wrap items-center gap-2">
          <label className="btn tinted sm flex-auto whitespace-nowrap">
            <Icon name="camera" /> {t('photo.take')}
            <input type="file" accept="image/*" capture="environment" className="sr-only" disabled={busy || reading} onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = '' }} />
          </label>
          <label className="btn tinted sm flex-auto whitespace-nowrap">
            <Icon name="image" /> {t('photo.choose')}
            <input type="file" accept="image/*" className="sr-only" disabled={busy || reading} data-testid="recipe-photo-input" onChange={(e) => { void pickPhoto(e.target.files?.[0]); e.target.value = '' }} />
          </label>
          {photo && <button className="btn danger sm flex-auto whitespace-nowrap" disabled={busy || reading} onClick={() => setPhoto(null)}><Icon name="trash" /> {t('recipe.photoRemove')}</button>}
        </div>
      </div>
      <div className="card">
        <label className="lbl" htmlFor="r-cooked">{t('recipe.cookedWeight')}</label>
        <NumberInput id="r-cooked" className="field on2" value={cooked} onChange={setCooked} placeholder={t('common.optional')} />
        <p className="small muted mt-2 mb-3">{t('recipe.cookedWeightHint')}</p>
        <TagField id="r-tags" tags={tags} draft={tagDraft} known={knownTags} onTags={setTags} onDraft={setTagDraft} />
      </div>

      {calc && 'error' in calc && <p className="small text-danger mb-3" role="alert">{calc.error}</p>}
      {calc && !('error' in calc) && (
        <div className="card">
          <h2 className="flex justify-between">
            <span>{t('recipe.perPortion')}</span>
            <span>{t('recipe.total')}: {calc.total.energy !== undefined ? fmt.energy(calc.total.energy) : '?'}{calc.weightG ? ` · ${fmt.grams(calc.weightG)}` : ''}</span>
          </h2>
          <div className="text-[1.75rem] font-semibold num mb-2">{calc.perServing.energy !== undefined ? fmt.energy(calc.perServing.energy) : '?'}</div>
          <NutrientRows nutrients={calc.perServing} flags={calc.flags} codes={CORE_CODES} />
        </div>
      )}
      {!ings.length && !kept.length && <p className="small muted mb-3">{t('recipe.empty')}</p>}

      {left.length + lost.length > 0 && (
        <div className="card flex items-center gap-3" role="status">
          <p className="small flex-1">{t('recipe.open', { n: left.length + lost.length })}</p>
          <button className="btn tinted xs flex-none" onClick={goToOpen}>{t('recipe.openShow')}</button>
        </div>
      )}
      {recipe ? (
        <div className={'save-bar' + (now !== saved ? ' show' : '')}>
          <button className="btn primary" onClick={save} disabled={!canSave || now === saved}>{t('common.save')}</button>
        </div>
      ) : (
        <button className="btn primary mb-2" data-tour="recipe-save" onClick={save} disabled={!canSave}>{t('common.save')}</button>
      )}
      {recipe && <button className="btn mb-2" onClick={() => router.push(`/recipes/new?copy=${recipe.id}`)}><Icon name="copy" /> {t('common.duplicate')}</button>}
      {recipe && <button className="btn danger" onClick={remove}><Icon name="trash" /> {t('common.delete')}</button>}
      <FoodPicker open={picking} onClose={() => { setPicking(false); setPlacing(null); setSwapping(null) }} onPick={add} initialQuery={swapping ? (swapping.query ?? swapping.name) : (placing?.query ?? '')} scan />
    </>
  )
}
