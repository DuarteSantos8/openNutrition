'use client'
// The person's own recipes and saved meals in the food browser: the two lists (with tag chips and
// a search field once they grow), and the same rows as hits in the food search.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useMemo, useState } from 'react'
import { useApp } from './AppProvider'
import { onceAtATime, portionOf, type SheetFood } from './FoodSheet'
import Icon from './Icon'
import { Macros } from './Macros'
import { RecipePhoto } from './RecipePhoto'
import { TagField, useKnownTags } from './TagField'
import { Empty, ErrorBox, Sheet, Skeleton, toast, errorText } from './ui'
import { foodChanged, undoToast, type Logged } from './undo'
import { keepTab } from '@/lib/client/addTab'
import { api, invalidate, useApi } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'
import { basisFromSnapshot } from '@/modules/diary/snapshot'
import type { FoodSnapshot } from '@/db/schema'
import { searchOwn } from '@/lib/ownSearch'
import { addTags, hasTag, tagKey, tagsIn } from '@/lib/tags'
import type { Food, Totals } from '@/lib/client/types'

export interface RecipeDto {
  id: string
  name: string
  servings: number
  /** missing in an answer the device cached before there were tags */
  tags?: string[]
  ingredients?: { name: string }[]
  /** missing from an older server */
  photoId?: string | null
  /** how much was logged last time; an older server does not say */
  last?: { amount: number; unit: string; mealSlot?: string }
  /** when that was (ms) */
  lastAt?: number
  nutrition: { perServing: Food['nutrients']; weightG: number | null; flags: Food['nutrientFlags'] }
}
interface SavedMealDto {
  id: string
  name: string
  tags?: string[]
  items: { name: string; amount: number; unit: string; snapshot: FoodSnapshot }[]
  totals: Totals
}

const ingredientNames = (r: RecipeDto) => (r.ingredients ?? []).map((i) => i.name)
/** From here on a list gets its own search field. */
const SEARCH_FROM = 9
/** Hits of one's own shown above the catalogue before "Show more". */
const FIRST_HITS = 4

/** One recipe. Among the recent foods (`recent`) it looks like one of them, without the way to its editor. */
export function RecipeRow({ r, date, meal, onPick, recent }: { r: RecipeDto; date: string; meal: string; onPick: (f: SheetFood) => void; recent?: boolean }) {
  const { t, fmt, user } = useApp()
  const n = r.nutrition
  const food: SheetFood = {
    foodId: null,
    recipeId: r.id,
    name: r.name,
    brand: null,
    source: 'recipe',
    // the server recomputes from the recipe; this basis drives the live preview
    basis: n.weightG
      ? { basisUnit: 'g', nutrients: Object.fromEntries(Object.entries(n.perServing).map(([k, v]) => [k, ((v as number) * r.servings * 100) / n.weightG!])), flags: n.flags, servings: [{ id: 'portion', label: t('recipe.perPortion'), quantity: n.weightG / r.servings, unit: 'g' }], defaultServingId: 'portion' }
      : { basisUnit: 'serving', nutrients: n.perServing, flags: n.flags, servings: [{ id: 'portion', label: t('recipe.perPortion'), quantity: 1, unit: 'serving' }], defaultServingId: 'portion' },
    license: null,
    attribution: t('source.recipe'),
    last: r.last ?? null,
  }
  /** the + is what the row says: as much as last time, else one portion */
  const again = r.last ? { amount: r.last.amount, unit: r.last.unit } : { amount: 1, unit: 'serving:portion' }
  const whole = again.amount === 1 && again.unit.startsWith('serving')
  const p = whole ? { label: t('recipe.perPortion'), nutrients: n.perServing } : portionOf(food.basis, again, t, user.unitSystem === 'imperial')
  const label = whole || !again.unit.startsWith('serving') ? p.label : `${Math.round(again.amount * 100) / 100} × ${t('common.serving')}`
  const log = () => onceAtATime(r.id, async () => {
    try {
      const made = await api<Logged>('/api/v1/diary/entries', { hint: { name: r.name, nutrients: p.nutrients }, body: { date, mealSlot: meal, recipeId: r.id, ...again, sourceKind: 'recipe' } })
      foodChanged()
      invalidate('/api/v1/recipes')
      undoToast([made], t('add.logged', { name: r.name }), t)
    } catch (e) {
      toast(errorText(e, t), true)
    }
  })
  const energy = p.nutrients.energy
  return (
    <div className="lrow-quick">
      <button className="lrow tap" onClick={() => onPick(food)}>
        {!recent && r.photoId && <RecipePhoto small className="recipe-thumb" photo={{ recipeId: r.id, id: r.photoId }} />}
        <span className="lrow-m">
          <span className={'lrow-t' + (recent ? ' clamp2' : '')}>{r.name}</span>
          {recent ? <Macros n={p.nutrients} /> : <Macros n={p.nutrients} lead={energy !== undefined ? fmt.energy(energy) : '?'} after={label} />}
        </span>
        {recent && (
          <span className="lrow-v num text-[0.9375rem]">
            {energy !== undefined ? fmt.energyNum(energy) : <span className="miss">?</span>}
            <span className="block small dim truncate max-w-[min(110px,26vw)]">{label}</span>
          </span>
        )}
      </button>
      {!recent && <Link className="iconbtn !bg-transparent self-center" href={`/recipes/${r.id}`} aria-label={t('common.edit')}><Icon name="pencil" /></Link>}
      <button className="quick-add" onClick={() => void log()} aria-label={t('add.logName', { name: r.name, amount: label })}><Icon name="plus" /></button>
    </div>
  )
}

/** Logs a saved meal and goes to the day it is on. */
function useLogMeal(date: string, meal: string) {
  const { t } = useApp()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const log = (m: SavedMealDto) => onceAtATime(m.id, async () => {
    setBusy(true)
    try {
      const r = await api<Logged>(`/api/v1/saved-meals/${m.id}/log`, { hint: { name: m.name, nutrients: m.totals.totals }, body: { date, mealSlot: meal } })
      foodChanged()
      undoToast([r], t('add.logged', { name: m.name }), t)
      router.push(date === localISO() ? '/' : `/?date=${date}`)
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  })
  return { log, busy }
}

function MealRow({ m, date, meal, onOpen }: { m: SavedMealDto; date: string; meal: string; onOpen: () => void }) {
  const { t, fmt } = useApp()
  const { log, busy } = useLogMeal(date, meal)
  return (
    <div className="lrow-quick">
      <button className="lrow tap" onClick={onOpen}>
        <span className="lrow-m">
          <span className="lrow-t">{m.name}</span>
          <Macros n={m.totals.totals} of={m.totals} lead={m.totals.totals.energy !== undefined ? fmt.energy(m.totals.totals.energy) : '?'} after={m.items.length > 1 && t('dash.entries', { n: m.items.length })} />
        </span>
      </button>
      <button className="quick-add" disabled={busy} onClick={() => void log(m)} aria-label={t('add.logName', { name: m.name, amount: t('dash.entries', { n: m.items.length }) })}><Icon name="plus" /></button>
    </div>
  )
}

/** What is in a saved meal, with the way to log it; name, tags and deleting are one tap further. */
function MealSheet({ meal, date, slot, onClose }: { meal: SavedMealDto | null; date: string; slot: string; onClose: () => void }) {
  const { t } = useApp()
  const [editing, setEditing] = useState<string | null>(null)
  const edit = !!meal && editing === meal.id
  const close = () => {
    setEditing(null)
    onClose()
  }
  return (
    <Sheet open={!!meal} onClose={close} title={edit ? t('meals.edit') : meal?.name}>
      {meal && (edit ? <MealForm key={meal.id} meal={meal} onClose={close} /> : <MealFoods key={meal.id} meal={meal} date={date} slot={slot} onEdit={() => setEditing(meal.id)} />)}
    </Sheet>
  )
}

function MealFoods({ meal, date, slot, onEdit }: { meal: SavedMealDto; date: string; slot: string; onEdit: () => void }) {
  const { t, fmt, user } = useApp()
  const { log, busy } = useLogMeal(date, slot)
  const n = meal.totals.totals
  return (
    <>
      <div className="mb-3"><Macros n={n} of={meal.totals} lead={n.energy !== undefined ? fmt.energy(n.energy) : '?'} /></div>
      <section className="sect-b mb-3">
        {meal.items.map((i, k) => {
          const p = portionOf(basisFromSnapshot(i.snapshot), i, t, user.unitSystem === 'imperial')
          return (
            <div key={k} className="lrow">
              <span className="lrow-m">
                <span className="lrow-t clamp2">{i.name}</span>
                {i.snapshot.source !== 'custom' && <span className="lrow-s">{p.label}</span>}
              </span>
              <span className="lrow-v num">{p.nutrients.energy !== undefined ? fmt.energyNum(p.nutrients.energy) : <span className="miss">?</span>}</span>
            </div>
          )
        })}
      </section>
      <button className="btn plain" onClick={onEdit}><Icon name="pencil" /> {t('meals.edit')}</button>
      <div className="sheet-foot">
        <button className="btn primary" disabled={busy} onClick={() => void log(meal)}>{t('meals.logIt', { meal: user.settings.mealSlots.find((x) => x.id === slot)?.name ?? t('drinks.title') })}</button>
      </div>
    </>
  )
}

/** Rename a saved meal, tag it or delete it. Its id stays, so the meal plan and the diary keep pointing at it. */
function MealForm({ meal, onClose }: { meal: SavedMealDto; onClose: () => void }) {
  const { t } = useApp()
  const known = useKnownTags()
  const [name, setName] = useState(meal.name)
  const [tags, setTags] = useState(meal.tags ?? [])
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)
  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true)
    try {
      await work()
      invalidate('/api/v1/saved-meals')
      toast(done)
      onClose()
    } catch (e) {
      toast(errorText(e, t), true)
      setBusy(false)
    }
  }
  const save = () => run(() => api(`/api/v1/saved-meals/${meal.id}`, { method: 'PATCH', body: { name: name.trim(), tags: addTags(tags, draft, known) } }), t('common.saved'))
  const remove = () => window.confirm(t('meals.deleteConfirm', { name: meal.name })) && void run(() => api(`/api/v1/saved-meals/${meal.id}`, { method: 'DELETE' }), t('common.deleted'))
  return (
    <>
      <label className="lbl" htmlFor="sm-name">{t('common.name')}</label>
      <input id="sm-name" className="field on2 mb-4" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} />
      <TagField id="sm-tags" tags={tags} draft={draft} known={known} onTags={setTags} onDraft={setDraft} />
      <button className="btn danger mt-4" disabled={busy} onClick={remove}><Icon name="trash" /> {t('common.delete')}</button>
      <div className="sheet-foot">
        <button className="btn primary" disabled={busy || !name.trim()} onClick={() => void save()}>{t('common.save')}</button>
      </div>
    </>
  )
}

/** What a list shows after its search field and its tag chips, and those controls themselves. */
function useListFilter<T extends { name: string; tags?: string[] }>(items: T[] | undefined, placeholder: string, more?: (x: T) => string[]) {
  const { t } = useApp()
  const [q, setQ] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const all = items ?? []
  const tags = tagsIn(all)
  // a tag that is gone from the list (edited away) no longer filters it
  const tag = tags.find((x) => picked !== null && tagKey(x) === tagKey(picked)) ?? null
  const searchable = all.length >= SEARCH_FROM
  const tagged = tag === null ? all : all.filter((x) => hasTag(x, tag))
  const shown = searchable && q.trim() ? searchOwn(q, tagged, more) : tagged
  const controls = (
    <>
      {searchable && <input className="field mb-3" type="search" enterKeyHint="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={placeholder} />}
      {tags.length > 0 && (
        <div className="chips mb-3" role="group" aria-label={t('tags.filter')}>
          {tags.map((x) => <button key={tagKey(x)} type="button" className={'chip' + (x === tag ? ' on' : '')} aria-pressed={x === tag} onClick={() => setPicked(x === tag ? null : x)}>{x}</button>)}
        </div>
      )}
      {all.length > 0 && shown.length === 0 && <Empty icon="magnifier" title={t('add.noneMatch')} />}
    </>
  )
  return { shown, controls }
}

export function Recipes({ date, meal, onPick }: { date: string; meal: string; onPick: (f: SheetFood) => void }) {
  const { t } = useApp()
  const r = useApi<{ items: RecipeDto[] }>('/api/v1/recipes')
  const { shown, controls } = useListFilter(r.data?.items, t('add.searchRecipes'), ingredientNames)
  if (r.error && !r.data) return <ErrorBox error={r.error} onRetry={r.reload} t={t} />
  if (r.data && !r.data.items.length)
    return <Empty icon="book" title={t('add.noRecipes')} action={<Link href="/recipes/new" className="btn tinted sm" onClick={() => keepTab('recipes')}>{t('add.newRecipe')}</Link>}>{t('add.recipesHint')}</Empty>
  return (
    <>
      {controls}
      <section className="sect-b">
        {!r.data ? <Skeleton h={56} /> : shown.map((x) => <RecipeRow key={x.id} r={x} date={date} meal={meal} onPick={onPick} />)}
        <Link href="/recipes/new" className="lrow tap acc" onClick={() => keepTab('recipes')}>
          <span className="lrow-i"><Icon name="plus" /></span>
          <span className="lrow-t">{t('add.newRecipe')}</span>
        </Link>
      </section>
    </>
  )
}

export function SavedMeals({ date, meal }: { date: string; meal: string }) {
  const { t } = useApp()
  const r = useApi<{ items: SavedMealDto[] }>('/api/v1/saved-meals')
  const [editing, setEditing] = useState<SavedMealDto | null>(null)
  const { shown, controls } = useListFilter(r.data?.items, t('add.searchMeals'))
  if (r.error && !r.data) return <ErrorBox error={r.error} onRetry={r.reload} t={t} />
  if (!r.data) return <Skeleton h={56} />
  return (
    <>
      {r.data.items.length === 0 && <Empty icon="bookmark" title={t('add.noMeals')}>{t('foods.mealsHint')}</Empty>}
      {controls}
      {shown.length > 0 && <section className="sect-b">{shown.map((m) => <MealRow key={m.id} m={m} date={date} meal={meal} onOpen={() => setEditing(m)} />)}</section>}
      <MealSheet meal={editing} date={date} slot={meal} onClose={() => setEditing(null)} />
    </>
  )
}

export interface OwnHits {
  recipes: RecipeDto[]
  meals: SavedMealDto[]
}

/** Both lists as the device has them; asking early means the search has them when it starts. */
export function useOwnLists(on: boolean, withMeals: boolean) {
  const recipes = useApi<{ items: RecipeDto[] }>(on ? '/api/v1/recipes' : null).data?.items
  const meals = useApi<{ items: SavedMealDto[] }>(on && withMeals ? '/api/v1/saved-meals' : null).data?.items
  return { recipes, meals }
}

/**
 * The person's own recipes (and saved meals, when a meal is being filled) that match the food
 * search. Searched on the device, so it works offline too.
 */
export function useOwnHits(q: string, withMeals: boolean): OwnHits {
  const { recipes, meals } = useOwnLists(!!q, withMeals)
  return useMemo(() => ({ recipes: searchOwn(q, recipes ?? [], ingredientNames), meals: searchOwn(q, meals ?? []) }), [q, recipes, meals])
}

export function OwnResults({ q, hits, date, meal, onPick }: { q: string; hits: OwnHits; date: string; meal: string; onPick: (f: SheetFood) => void }) {
  const { t } = useApp()
  const [all, setAll] = useState(false)
  const [editing, setEditing] = useState<SavedMealDto | null>(null)
  // both kinds in one order: what has the query in its name before a recipe that only contains it
  const rows = useMemo(() => {
    const own = [...hits.recipes.map((r) => ({ name: r.name, r, m: null })), ...hits.meals.map((m) => ({ name: m.name, r: null, m }))]
    return searchOwn(q, own, (x) => (x.r ? ingredientNames(x.r) : []))
  }, [q, hits])
  const title = [hits.recipes.length ? t('add.tab.recipes') : null, hits.meals.length ? t('add.tab.meals') : null].filter(Boolean).join(' · ')
  return (
    <>
      {rows.length > 0 && (
        <>
          <div className="sec-t !mt-0"><span>{title}</span></div>
          <section className="sect-b mb-3" aria-label={title}>
            {(all ? rows : rows.slice(0, FIRST_HITS)).map((x) => (x.r ? <RecipeRow key={x.r.id} r={x.r} date={date} meal={meal} onPick={onPick} /> : <MealRow key={x.m.id} m={x.m} date={date} meal={meal} onOpen={() => setEditing(x.m)} />))}
            {!all && rows.length > FIRST_HITS && (
              <button className="lrow tap acc justify-center" onClick={() => setAll(true)}>
                <span className="lrow-t">{t('foods.more')} ({rows.length - FIRST_HITS})</span>
              </button>
            )}
          </section>
        </>
      )}
      <MealSheet meal={editing} date={date} slot={meal} onClose={() => setEditing(null)} />
    </>
  )
}
