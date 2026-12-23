'use client'
// One place to find food, used twice: the Foods tab (browse, then log to the meal of the hour)
// and "add to a meal" (the meal is set). Search sits on top and searches as you type; without a
// query the lists below show what is quick to reach: recent, favourites, recipes, saved meals,
// own products and the catalogue's categories.
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { useApp } from './AppProvider'
import { SwipeRow } from './SwipeRow'
import { FoodRow } from './FoodRow'
import { DescribeSheet } from './DescribeSheet'
import { QuickSheet } from './QuickSheet'
import { FoodSheet, logLast, sheetFoodFromFood, type SheetFood } from './FoodSheet'
import Icon from './Icon'
import { foodChanged, undoToast, type Logged } from './undo'
import { OwnResults, Recipes, SavedMeals, useOwnHits, useOwnLists } from './OwnMeals'
import { Empty, ErrorBox, Segmented, Sheet, Skeleton, toast, errorText, Tip } from './ui'
import { api, ApiError, invalidate, useApi } from '@/lib/client/api'
import { localISO } from '@/lib/client/format'
import { nutrientsFor } from '@/lib/nutrients/calc'
import { portionFor } from './units'
import { searchOwn } from '@/lib/ownSearch'
import type { Food } from '@/lib/client/types'
import type { MessageKey } from '@/i18n'
import { catLabel } from '@/lib/client/categories'

type View = 'recent' | 'favourites' | 'recipes' | 'meals' | 'mine' | 'categories'

function useDebounced<T>(v: T, ms: number): T {
  const [d, setD] = useState(v)
  useEffect(() => {
    const id = setTimeout(() => setD(v), ms)
    return () => clearTimeout(id)
  }, [v, ms])
  return d
}

export function FoodBrowser({ mode, date, meal }: { mode: 'log' | 'browse'; date: string; meal: string }) {
  const { t, user } = useApp()
  const [q, setQ] = useState('')
  const [category, setCategory] = useState<string | null>(null)
  const [view, setView] = useState<View>(mode === 'browse' ? 'categories' : 'recent')
  const [selected, setSelected] = useState<{ food: SheetFood; kind: string } | null>(null)
  const [quick, setQuick] = useState(false)
  const [averaging, setAveraging] = useState(false)
  const [describing, setDescribing] = useState(false)
  // several foods at once: tap to tick, then one Log button
  const [multi, setMulti] = useState(false)
  const [byProtein, setByProtein] = useState(false)
  const [picked, setPicked] = useState<Food[]>([])
  // Recent in two orders: the latest first, or what you log most often (#61, in a meal: that meal)
  const [often, setOftenState] = useState(() => typeof window !== 'undefined' && localStorage.getItem('on.recentOrder') === 'often')
  const setOften = (v: boolean) => {
    setOftenState(v)
    localStorage.setItem('on.recentOrder', v ? 'often' : 'latest')
  }
  const done = useRef(false)
  const favs = useApi<{ items: Food[] }>('/api/v1/favourites')
  const favIds = new Set(favs.data?.items.map((f) => f.id))
  const dq = useDebounced(q.trim(), 220)
  const searching = dq.length >= 2 || !!category
  // asked for with the first letter, so one's own hits are there before the catalogue's
  useOwnLists(!!q.trim(), mode === 'log')
  const pick = (f: Food, kind: string) => {
    if (multi) setPicked((p) => (p.some((x) => x.id === f.id) ? p.filter((x) => x.id !== f.id) : [...p, f]))
    else setSelected({ food: sheetFoodFromFood(f), kind })
  }
  const several = (
    <button type="button" className={'chip inline-flex items-center gap-1.5' + (multi ? ' on' : '')} aria-pressed={multi} onClick={() => { setMulti(!multi); setPicked([]) }}>
      <Icon name="checkCircle" /> {t('add.multi')}
    </button>
  )
  const pickedIds = multi ? new Set(picked.map((f) => f.id)) : null
  const qs = `?date=${date}&meal=${meal}`

  const views: { value: View; label: string }[] =
    mode === 'browse'
      ? [
          { value: 'categories', label: t('foods.view.categories') },
          { value: 'recent', label: t('add.tab.recent') },
          { value: 'favourites', label: t('add.tab.favourites') },
          { value: 'recipes', label: t('add.tab.recipes') },
          { value: 'mine', label: t('foods.view.mine') },
        ]
      : [
          { value: 'recent', label: t('add.tab.recent') },
          { value: 'favourites', label: t('add.tab.favourites') },
          { value: 'recipes', label: t('add.tab.recipes') },
          { value: 'meals', label: t('add.tab.meals') },
        ]

  return (
    <>
      <div className="fb-search" data-tour="add-search">
        <span className="fb-search-i"><Icon name="magnifier" /></span>
        <input
          className="field"
          type="search"
          inputMode="search"
          enterKeyHint="search"
          autoFocus={mode === 'log'}
          placeholder={t('add.searchPlaceholder')}
          aria-label={t('add.searchPlaceholder')}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          // the last search is done with once something from it is logged: typing starts the next one
          onClick={(e) => {
            if (done.current) e.currentTarget.select()
            done.current = false
          }}
        />
        {q && (
          <button className="fb-clear" onClick={() => setQ('')} aria-label={t('common.clear')}>
            <Icon name="xmark" />
          </button>
        )}
      </div>

      {!searching && (
        <div className="fb-actions" data-tour="add-actions">
          <Link href={`/scan${qs}`} className="fb-action"><span className="qa-i" style={{ '--tint': 'var(--orange)' } as React.CSSProperties}><Icon name="barcode" /></span>{t('dash.quick.scan')}</Link>
          {mode === 'log' ? (
            <>
              <Link href={`/photo${qs}`} className="fb-action"><span className="qa-i" style={{ '--tint': 'var(--purple)' } as React.CSSProperties}><Icon name="camera" /></span>{t('dash.quick.photo')}</Link>
              <button onClick={() => setDescribing(true)} className="fb-action"><span className="qa-i" style={{ '--tint': 'var(--pink, #ff375f)' } as React.CSSProperties}><Icon name="mic" /></span>{t('describe.short')}</button>
              <button onClick={() => setQuick(true)} className="fb-action"><span className="qa-i" style={{ '--tint': 'var(--teal)' } as React.CSSProperties}><Icon name="bolt" /></span>{t('add.tab.quick')}</button>
              {meal !== 'drinks' && <button onClick={() => setAveraging(true)} className="fb-action"><span className="qa-i" style={{ '--tint': 'var(--indigo)' } as React.CSSProperties}><Icon name="clock" /></span>{t('avg.short')}</button>}
            </>
          ) : (
            <>
              <Link href="/recipes/new" className="fb-action"><span className="qa-i" style={{ '--tint': 'var(--indigo)' } as React.CSSProperties}><Icon name="book" /></span>{t('add.newRecipe')}</Link>
              <Link href="/contribute" className="fb-action"><span className="qa-i" style={{ '--tint': 'var(--teal)' } as React.CSSProperties}><Icon name="plusCircle" /></span>{t('foods.addProduct')}</Link>
            </>
          )}
        </div>
      )}

      {searching && (
        <div className="mb-3 flex gap-2 flex-wrap">
          {mode === 'log' && several}
          <button className={'chip inline-flex items-center gap-1.5' + (byProtein ? ' on' : '')} aria-pressed={byProtein} onClick={() => setByProtein(!byProtein)}>
            <Icon name="drumstick" /> {t('add.byProtein')}
          </button>
        </div>
      )}

      {category && (
        <div className="mb-3">
          <button className="chip on inline-flex items-center gap-1.5" onClick={() => setCategory(null)}>
            {catLabel(t, category)} <Icon name="xmark" />
          </button>
        </div>
      )}

      {searching ? (
        <SearchResults q={dq} category={category} byProtein={byProtein} onPick={(f) => pick(f, 'search')} onQuick={(f) => { done.current = true; void logLast(f, date, meal, t, user.locale).catch((e) => toast(errorText(e, t), true)) }} pickedIds={pickedIds} mode={mode} date={date} meal={meal} onRecipe={(food) => setSelected({ food, kind: 'recipe' })} />
      ) : (
        <>
          <div className="seg-range" data-tour="add-tabs">
            <Segmented value={view} onChange={setView} options={views.map((v) => ({ value: v.value, label: <span className="text-[0.8125rem]">{v.label}</span> }))} />
          </div>
          {view === 'categories' && <Categories onPick={setCategory} />}
          {view === 'recent' && (
            <div className="mb-2 flex gap-2 flex-wrap justify-between">
              <div className="flex gap-2" role="group" aria-label={t('add.order')}>
                <button type="button" className={'chip' + (often ? '' : ' on')} aria-pressed={!often} onClick={() => setOften(false)}>{t('add.order.latest')}</button>
                <button type="button" className={'chip' + (often ? ' on' : '')} aria-pressed={often} onClick={() => setOften(true)}>{t('add.order.often')}</button>
              </div>
              {mode === 'log' && several}
            </div>
          )}
          {view === 'recent' && (
            <FoodList
              key={often ? 'often' : 'latest'}
              path={often ? `/api/v1/foods/frequent?today=${localISO()}${mode === 'log' && meal !== 'drinks' ? `&meal=${meal}` : ''}` : '/api/v1/foods/recent'}
              favIds={favIds}
              tip={<Tip id="swipe-food" icon="plus">{t('tip.swipeFood')}</Tip>}
              action={
                // nothing eaten yet: everyday foods to tap instead of an empty page
                often ? undefined : (
                  <>
                    <p className="small muted mb-3">{t('add.startersHint')}</p>
                    <div className="chips !flex-wrap justify-center">
                      {t('add.starters').split(', ').map((w) => <button key={w} type="button" className="chip" onClick={() => setQ(w)}>{w}</button>)}
                    </div>
                  </>
                )
              }
              empty={often ? t(mode === 'log' ? 'add.noFrequentMeal' : 'add.noFrequent') : t('add.noRecent')}
              icon={often ? 'chartLine' : 'history'}
              onPick={(f) => pick(f, 'recent')}
              pickedIds={pickedIds}
              onQuick={(f) => void logLast(f, date, meal, t, user.locale).catch((e) => toast(errorText(e, t), true))}
            />
          )}
          {view === 'favourites' && mode === 'log' && <div className="mb-2">{several}</div>}
          {view === 'favourites' && <FoodList path="/api/v1/favourites" favIds={favIds} empty={t('add.noFavourites')} icon="star" onPick={(f) => pick(f, 'favourite')} pickedIds={pickedIds} onQuick={(f) => void logLast(f, date, meal, t, user.locale).catch((e) => toast(errorText(e, t), true))} />}
          {view === 'mine' && <FoodList path="/api/v1/foods?mine=true&pageSize=50" favIds={favIds} empty={t('foods.noMine')} icon="plusCircle" onPick={(f) => pick(f, 'search')} pickedIds={pickedIds} onQuick={(f) => void logLast(f, date, meal, t, user.locale).catch((e) => toast(errorText(e, t), true))} action={<Link href="/contribute" className="btn tinted sm">{t('foods.addProduct')}</Link>} />}
          {view === 'recipes' && <Recipes date={date} meal={meal} onPick={(food) => setSelected({ food, kind: 'recipe' })} />}
          {view === 'meals' && <SavedMeals date={date} meal={meal} />}
        </>
      )}

      <FoodSheet
        open={!!selected}
        onClose={() => setSelected(null)}
        food={selected?.food ?? null}
        date={date}
        meal={meal}
        sourceKind={selected?.kind}
        onLogged={() => { done.current = true }}
        favourite={selected?.food.foodId ? favIds.has(selected.food.foodId) : false}
      />
      <QuickSheet open={quick} onClose={() => setQuick(false)} date={date} meal={meal} />
      <AverageSheet open={averaging} onClose={() => setAveraging(false)} date={date} meal={meal} />
      <DescribeSheet open={describing} onClose={() => setDescribing(false)} date={date} meal={meal} />
      {multi && picked.length > 0 && <MultiBar picked={picked} date={date} meal={meal} onDone={() => { setPicked([]); setMulti(false) }} onSome={(done) => setPicked((p) => p.filter((f) => !done.has(f.id)))} />}
    </>
  )
}

/** The bar under a multi-pick: what the ticked foods add up to, and one button to log them all. */
function MultiBar({ picked, date, meal, onDone, onSome }: { picked: Food[]; date: string; meal: string; onDone: () => void; onSome: (done: Set<string>) => void }) {
  const { t, fmt, user } = useApp()
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const imperial = user.unitSystem === 'imperial'
  const rows = picked.map((f) => {
    const b = sheetFoodFromFood(f).basis
    const p = portionFor(b, f.last, imperial)
    let nutrients
    try {
      nutrients = nutrientsFor(b, p).nutrients
    } catch {
      nutrients = undefined
    }
    return { f, p, nutrients }
  })
  const known = rows.every((r) => r.nutrients?.energy !== undefined)
  const kcal = rows.reduce((a, r) => a + (r.nutrients?.energy ?? 0), 0)
  async function logAll() {
    setBusy(true)
    const made: Logged[] = []
    try {
      // one after the other, through the same queue as single logs (works offline too)
      for (const r of rows) made.push(await api<Logged>('/api/v1/diary/entries', { hint: { name: r.f.name, nutrients: r.nutrients }, body: { date, mealSlot: meal, foodId: r.f.id, amount: r.p.amount, unit: r.p.unit, sourceKind: r.f.last ? 'recent' : 'search' } }))
      foodChanged()
      undoToast(made, t('add.multiLogged', { n: rows.length }), t)
      onDone()
      router.push(date === localISO() ? '/' : `/?date=${date}`)
    } catch (e) {
      // some are in already: they leave the selection, so the next try does not log them twice, and one
      // message says both (a second toast would hide the reason)
      if (!made.length) return toast(errorText(e, t), true)
      foodChanged()
      onSome(new Set(rows.slice(0, made.length).map((r) => r.f.id)))
      undoToast(made, `${t('add.multiLogged', { n: made.length })} ${errorText(e, t)}`, t)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="multi-bar" role="region" aria-label={t('add.multi')}>
      <button className="btn primary" disabled={busy} onClick={logAll}>
        {busy ? t('common.loading') : t('add.multiLog', { n: rows.length, kcal: `${known ? '' : '≥ '}${fmt.energyNum(kcal)} ${fmt.energyUnit}` })}
      </button>
      <p className="small muted text-center mt-1.5">{t('add.multiHint')}</p>
    </div>
  )
}

/** Foods whose name or brand contains every word of the query (accents ignored), without repeats. */
function localMatches(q: string, list: Food[]): Food[] {
  return searchOwn(q, [...new Map(list.map((f) => [f.id, f])).values()], (f) => [f.brand ?? ''])
}

interface SearchProps {
  q: string
  category: string | null
  byProtein?: boolean
  onPick: (f: Food) => void
  /** logs a food eaten before with its last portion */
  onQuick: (f: Food) => void
  pickedIds?: Set<string> | null
  mode: 'log' | 'browse'
  date: string
  meal: string
  onRecipe: (f: SheetFood) => void
}

function SearchResults({ q, category, byProtein, onPick, onQuick, pickedIds, mode, date, meal, onRecipe }: SearchProps) {
  const { t, user } = useApp()
  const [page, setPage] = useState(1)
  const [seen, setSeen] = useState(q + '|' + category + '|' + byProtein)
  const [online, setOnline] = useState<{ provider: string; items: Food[]; country?: string | null } | null>(null)
  const [onlineBusy, setOnlineBusy] = useState(false)
  const [onlineError, setOnlineError] = useState<ApiError | null>(null)
  // a new query starts again on page one, without the previous online results
  if (seen !== q + '|' + category + '|' + byProtein) {
    setSeen(q + '|' + category + '|' + byProtein)
    setPage(1)
    setOnline(null)
    setOnlineError(null)
  }
  const pathOf = (n: number) => `/api/v1/foods?q=${encodeURIComponent(q)}&page=${n}${q.length >= 2 ? '&remember=1' : ''}${category ? `&category=${encodeURIComponent(category)}` : ''}${byProtein ? '&sort=protein' : ''}`
  const res = useApi<{ items: Food[]; hasMore: boolean }>(pathOf(1))
  const sources = useApi<{ sources: { id: string; live: boolean }[] }>('/api/v1/sources')
  const live = (id: string) => !!sources.data?.sources.find((s) => s.id === id && s.live)
  // offline the catalogue is out of reach: search what this device has seen instead
  const offline = !!res.error?.offline
  const recent = useApi<{ items: Food[] }>(offline ? '/api/v1/foods/recent' : null)
  const favs = useApi<{ items: Food[] }>(offline ? '/api/v1/favourites' : null)
  // one's own recipes and saved meals first (#133); a category is about the catalogue only
  const own = useOwnHits(category || q.length < 2 ? '' : q, mode === 'log')
  const hasOwn = own.recipes.length + own.meals.length > 0
  const local = offline ? localMatches(q, [...(favs.data?.items ?? []), ...(recent.data?.items ?? [])]) : []

  // a preferred country (#59): Open Food Facts can stay in it, or search everywhere as before
  const country = user.settings.offCountry ?? null
  const countryName = country ? new Intl.DisplayNames([user.locale], { type: 'region' }).of(country) ?? country : null
  async function searchOnline(provider: 'off' | 'usda', inCountry = false) {
    setOnlineBusy(true)
    setOnlineError(null)
    try {
      const r = await api<{ items: Food[] }>('/api/v1/foods/external-search', { body: { provider, q, inCountry } })
      if (!Array.isArray(r?.items)) throw new ApiError(502, 'bad_answer', 'Unexpected answer from the server')
      setOnline({ provider, items: r.items, country: inCountry ? countryName : null })
    } catch (e) {
      setOnlineError(e as ApiError)
    } finally {
      setOnlineBusy(false)
    }
  }

  return (
    <>
      <OwnResults key={q} q={q} hits={own} date={date} meal={meal} onPick={onRecipe} />
      {res.error && !offline && <ErrorBox error={res.error} onRetry={res.reload} t={t} />}
      {offline && (
        <>
          <div className="banner"><Icon name="cloudSlash" /><span>{t('foods.offlineSearch')}</span></div>
          {local.length > 0 ? (
            <section className="sect-b mb-3">{local.map((f) => <FoodRow key={f.id} food={f} onClick={() => onPick(f)} onQuick={f.last ? () => onQuick(f) : undefined} checked={pickedIds ? pickedIds.has(f.id) : undefined} />)}</section>
          ) : (
            !hasOwn && <Empty icon="magnifier" title={t('add.noResults')}>{t('foods.offlineNone')}</Empty>
          )}
        </>
      )}
      {!res.data && !res.error && <><Skeleton h={56} /><Skeleton h={56} /><Skeleton h={56} /></>}
      {hasOwn && res.data && res.data.items.length > 0 && <div className="sec-t"><span>{t('foods.title')}</span></div>}
      {res.data && res.data.items.length > 0 && (
        <section className="sect-b mb-3" aria-label={t('add.tab.search')}>
          {res.data.items.map((f) => <FoodRow key={f.id} food={f} onClick={() => onPick(f)} onQuick={() => onQuick(f)} checked={pickedIds ? pickedIds.has(f.id) : undefined} showDensity={byProtein} />)}
          {Array.from({ length: page - 1 }, (_, i) => (
            <MoreFoods key={i} path={pathOf(i + 2)} last={i + 2 === page} onMore={() => setPage((p) => p + 1)} onPick={onPick} onQuick={onQuick} pickedIds={pickedIds} showDensity={byProtein} />
          ))}
          {page === 1 && res.data.hasMore && (
            <button className="lrow tap acc justify-center" onClick={() => setPage((p) => p + 1)}>
              <span className="lrow-t">{t('foods.more')}</span>
            </button>
          )}
        </section>
      )}
      {res.data && res.data.items.length === 0 && !hasOwn && <Empty icon="magnifier" title={t('add.noResults')}>{q.length >= 2 ? t('foods.noResultsHint') : null}</Empty>}

      {q.length >= 2 && res.data && (
        <div className="sect-b mt-1">
          {live('off') && countryName && (
            <button className="lrow tap" onClick={() => searchOnline('off', true)} disabled={onlineBusy}>
              <span className="lrow-i" style={{ '--tint': 'var(--blue)' } as React.CSSProperties}><Icon name="mapPin" /></span>
              <span className="lrow-m"><span className="lrow-t">{onlineBusy ? t('common.loading') : t('add.searchIn', { country: countryName })}</span></span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
          )}
          {live('off') && (
            <button className="lrow tap" onClick={() => searchOnline('off')} disabled={onlineBusy}>
              <span className="lrow-i" style={{ '--tint': 'var(--blue)' } as React.CSSProperties}><Icon name="globe" /></span>
              <span className="lrow-m"><span className="lrow-t">{onlineBusy && !countryName ? t('common.loading') : countryName ? t('add.searchEverywhere') : t('add.searchOnline')}</span><span className="lrow-s">{t('add.searchOnlineHint')}</span></span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
          )}
          {live('usda') && (
            <button className="lrow tap" onClick={() => searchOnline('usda')} disabled={onlineBusy}>
              <span className="lrow-i" style={{ '--tint': 'var(--indigo)' } as React.CSSProperties}><Icon name="globe" /></span>
              <span className="lrow-m"><span className="lrow-t">{t('add.searchUsda')}</span></span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
          )}
          <Link className="lrow tap" href={`/contribute?name=${encodeURIComponent(q)}`}>
            <span className="lrow-i" style={{ '--tint': 'var(--teal)' } as React.CSSProperties}><Icon name="plusCircle" /></span>
            <span className="lrow-m"><span className="lrow-t">{t('add.contribute')}</span></span>
            <span className="lrow-c"><Icon name="chevronRight" /></span>
          </Link>
        </div>
      )}
      {onlineError && <div className="mt-3"><ErrorBox error={onlineError} t={t} /></div>}
      {online && (
        <>
          <div className="sec-t"><span>{t('add.onlineResults')}</span><span>{t(`source.${online.provider}` as MessageKey)}{online.country ? ` · ${online.country}` : ''}</span></div>
          {online.items.length === 0 ? <Empty icon="globe" title={t('add.noResults')} /> : <section className="sect-b">{online.items.map((f) => <FoodRow key={f.id} food={f} onClick={() => onPick(f)} checked={pickedIds ? pickedIds.has(f.id) : undefined} />)}</section>}
        </>
      )}
    </>
  )
}

/** The next foods of a search, under the ones already there. */
function MoreFoods({ path, last, onMore, onPick, onQuick, pickedIds, showDensity }: { path: string; last: boolean; onMore: () => void; onPick: (f: Food) => void; onQuick: (f: Food) => void; pickedIds?: Set<string> | null; showDensity?: boolean }) {
  const { t } = useApp()
  const r = useApi<{ items: Food[]; hasMore: boolean }>(path)
  if (r.error && !r.data) return <ErrorBox error={r.error} onRetry={r.reload} t={t} />
  if (!r.data) return <Skeleton h={56} />
  return (
    <>
      {r.data.items.map((f) => <FoodRow key={f.id} food={f} onClick={() => onPick(f)} onQuick={() => onQuick(f)} checked={pickedIds ? pickedIds.has(f.id) : undefined} showDensity={showDensity} />)}
      {last && r.data.hasMore && (
        <button className="lrow tap acc justify-center" onClick={onMore}>
          <span className="lrow-t">{t('foods.more')}</span>
        </button>
      )}
    </>
  )
}

function FoodList({ path, empty, icon, onPick, onQuick, action, tip, favIds, pickedIds }: { path: string; tip?: React.ReactNode; empty: string; icon: string; onPick: (f: Food) => void; onQuick?: (f: Food) => void; action?: React.ReactNode; favIds?: Set<string>; pickedIds?: Set<string> | null }) {
  const { t } = useApp()
  async function toggleFav(f: Food) {
    const on = !favIds?.has(f.id)
    try {
      await api(`/api/v1/favourites/${f.id}`, { method: on ? 'PUT' : 'DELETE' })
      invalidate('/api/v1/favourites')
      toast(on ? t('food.favAdded', { name: f.name }) : t('food.favRemoved', { name: f.name }))
    } catch (e) {
      toast(errorText(e, t), true)
    }
  }
  const r = useApi<{ items: Food[] }>(path)
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} t={t} />
  if (!r.data) return <><Skeleton h={56} /><Skeleton h={56} /></>
  if (!r.data.items.length) return <Empty icon={icon} title={empty} action={action} />
  // swipe: toward the end logs it again (recent foods), toward the start (un)marks a favourite
  return (
    <>
    <section className="sect-b">
      {r.data.items.map((f, idx) => (
        <SwipeRow
          key={f.id}
          peek={idx === 0 && onQuick ? 'food' : undefined}
          onCopy={onQuick && f.last ? () => onQuick(f) : undefined}
          copyIcon="plus"
          copyLabel={t('add.logShort')}
          onDelete={() => void toggleFav(f)}
          deleteIcon={favIds?.has(f.id) ? 'star' : 'starFill'}
          deleteLabel={favIds?.has(f.id) ? t('food.unfavourite') : t('food.favourite')}
          deleteTone="yellow"
        >
          <FoodRow food={f} onClick={() => onPick(f)} onQuick={onQuick && (() => onQuick(f))} checked={pickedIds ? pickedIds.has(f.id) : undefined} />
        </SwipeRow>
      ))}
    </section>
    {/* under the foods: they are what this screen is opened for */}
    {tip && <div className="mt-3">{tip}</div>}
    </>
  )
}

const CAT_ICON: [RegExp, string, string][] = [
  [/vegetable/i, 'carrot', 'var(--green)'],
  [/fruit/i, 'apple', 'var(--red)'],
  [/dairy|milk|cheese/i, 'milk', 'var(--blue)'],
  [/egg/i, 'egg', 'var(--yellow)'],
  [/cereal|grain|pasta/i, 'wheat', 'var(--yellow)'],
  [/baked|bread/i, 'wheat', 'var(--orange)'],
  [/legume/i, 'leaf', 'var(--teal)'],
  [/nut|seed/i, 'nut', 'var(--orange)'],
  [/fish|shellfish/i, 'fish', 'var(--indigo)'],
  [/poultry/i, 'drumstick', 'var(--orange)'],
  [/beef|pork|lamb|sausage|meat/i, 'beef', 'var(--red)'],
  [/beverage|drink/i, 'cup', 'var(--teal)'],
  [/fat|oil/i, 'drop', 'var(--yellow)'],
  [/sweet|snack/i, 'cookie', 'var(--purple)'],
  [/spice|herb/i, 'leaf', 'var(--green)'],
]


function Categories({ onPick }: { onPick: (c: string) => void }) {
  const { t } = useApp()
  const r = useApi<{ items: { name: string; count: number }[] }>('/api/v1/foods/categories')
  if (r.error) return <ErrorBox error={r.error} onRetry={r.reload} t={t} />
  if (!r.data) return <><Skeleton h={56} /><Skeleton h={56} /></>
  if (!r.data.items.length) return <Empty icon="leaf" title={t('foods.noCategories')} />
  return (
    <section className="sect-b">
      {r.data.items.map((c) => {
        const [, icon, tint] = CAT_ICON.find(([re]) => re.test(c.name)) ?? [null, 'utensils', 'var(--grey)']
        return (
          <button key={c.name} className="lrow tap" onClick={() => onPick(c.name)}>
            <span className="lrow-i" style={{ '--tint': tint } as React.CSSProperties}><Icon name={icon} /></span>
            <span className="lrow-m"><span className="lrow-t">{catLabel(t, c.name)}</span></span>
            <span className="lrow-v num">{c.count}</span>
            <span className="lrow-c"><Icon name="chevronRight" /></span>
          </button>
        )
      })}
    </section>
  )
}

/**
 * "My average dinner": for a meal that was not tracked. Shows what this meal usually is for this
 * person (or, with too little history, a usual share of their day) and logs it as an estimate.
 */
function AverageSheet({ open, onClose, date, meal }: { open: boolean; onClose: () => void; date: string; meal: string }) {
  const { t, user } = useApp()
  const slot = user.settings.mealSlots.find((s) => s.id === meal)?.name ?? meal
  return (
    <Sheet open={open} onClose={onClose} title={t('avg.title', { meal: slot })}>
      {open && <AverageBody onClose={onClose} date={date} meal={meal} slot={slot} />}
    </Sheet>
  )
}

type Average = { basis: 'own' | 'typical'; days: number; fromTargets: boolean; share: number; nutrients: Record<string, number> }

function AverageBody({ onClose, date, meal, slot }: { onClose: () => void; date: string; meal: string; slot: string }) {
  const { t, fmt } = useApp()
  const router = useRouter()
  const r = useApi<Average>(`/api/v1/diary/average?meal=${encodeURIComponent(meal)}&date=${date}`)
  const [busy, setBusy] = useState(false)
  const a = r.data
  async function save() {
    if (!a) return
    setBusy(true)
    try {
      const name = t('avg.title', { meal: slot })
      const made = await api<Logged>('/api/v1/diary/entries', {
        hint: { name, nutrients: a.nutrients },
        body: { date, mealSlot: meal, amount: 1, unit: 'serving', sourceKind: 'custom', estimated: true, snapshot: { name, source: 'average', sourceId: meal, basisUnit: 'serving', nutrients: a.nutrients, servings: [{ id: 'entry', label: 'entry', quantity: 1, unit: 'serving' }], defaultServingId: 'entry' } },
      })
      invalidate('/api/v1/diary/', '/api/v1/analytics/')
      undoToast([made], t('add.logged', { name }), t)
      onClose()
      router.push(date === localISO() ? '/' : `/?date=${date}`)
    } catch (e) {
      toast(errorText(e, t), true)
    } finally {
      setBusy(false)
    }
  }
  if (!a) return <div className="sect-b skeleton" style={{ height: 180 }} />
  const row = (k: string, label: string) =>
    a.nutrients[k] === undefined ? null : (
      <div key={k} className="lrow t-row">
        <span className="lrow-m"><span className="lrow-t">{label}</span></span>
        <span className="num">{k === 'energy' ? `${fmt.energyNum(a.nutrients[k])} ${fmt.energyUnit}` : `${fmt.num(a.nutrients[k], 0)} g`}</span>
      </div>
    )
  return (
    <>
      <p className="small muted mb-3">{a.basis === 'own' ? t('avg.own', { n: a.days, meal: slot }) : t(a.fromTargets ? 'avg.typicalTarget' : 'avg.typical', { pct: Math.round(a.share * 100), meal: slot })}</p>
      <div className="sect-b !bg-surface mb-1">
        {row('energy', t('nutrient.energy'))}
        {row('protein', t('nutrient.protein'))}
        {row('carbohydrate', t('nutrient.carbohydrate'))}
        {row('fat', t('nutrient.fat'))}
      </div>
      <p className="small muted mt-2">{t('avg.note')}</p>
      <div className="sheet-foot">
        <button className="btn primary" disabled={busy} onClick={() => void save()}>{t('food.log')}</button>
      </div>
    </>
  )
}
