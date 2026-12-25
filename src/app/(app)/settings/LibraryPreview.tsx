'use client'
// What a library file (own recipes and foods, #163) would bring: three lines to look into, and one
// button. While ingredients are open the button asks about them, one at a time; then it imports.
import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '@/components/AppProvider'
import { FoodPicker } from '@/components/FoodPicker'
import { sheetFoodFromFood } from '@/components/FoodSheet'
import Icon from '@/components/Icon'
import { Macros } from '@/components/Macros'
import { NumberInput, Row, Sheet } from '@/components/ui'
import { unitOptions, unitWord } from '@/components/units'
import type { MessageKey, T } from '@/i18n'
import { fits, itemFood, MAX_AMOUNT, noChoices, recipeState, suggestion, type ItemChoice, type LibraryChoices, type LibraryLine, type LibraryPlan, type LibraryRecipe, type PickFood } from '@/lib/import/library-plan'
import { nutrientsFor, type NutritionBasis } from '@/lib/nutrients/calc'

type Fmt = ReturnType<typeof useApp>['fmt']
type Question = { kind: 'item'; item: string } | { kind: 'amount'; line: LibraryLine; food: PickFood; recipe: LibraryRecipe } | { kind: 'recipe'; recipe: LibraryRecipe }

const perText = (b: NutritionBasis, t: T) => (b.basisUnit === 'g' ? t('common.per100g') : b.basisUnit === 'ml' ? t('common.per100ml') : t('common.perServing'))

function portionEnergy(b: NutritionBasis, fmt: Fmt): string {
  try {
    const e = nutrientsFor(b, { amount: 1, unit: 'serving' }).nutrients.energy
    return e === undefined ? '?' : fmt.energy(e)
  } catch {
    return '?'
  }
}

/** The amount as the file says it: "3 piece, 210 g". */
function said(l: LibraryLine, t: T, fmt: Fmt): string {
  const unit = l.unit === 'fl_oz' ? 'fl oz' : l.unit ? unitWord(l.unit, t) : unitWord(l.word, t)
  return [l.amount ? `${fmt.num(l.amount, 2)} ${unit}`.trim() : l.word, l.grams && l.unit !== 'g' ? `${fmt.num(l.grams, 1)} g` : ''].filter(Boolean).join(', ')
}

/** A food with what is in it, so the right one can be told from its neighbour. */
function FoodLine({ name, basis, note }: { name: string; basis: NutritionBasis; note?: string }) {
  const { t, fmt } = useApp()
  return (
    <div className="lrow">
      <span className="lrow-m">
        <span className="lrow-t clamp2">{name}</span>
        <Macros n={basis.nutrients} lead={note} />
      </span>
      <span className="lrow-v num text-[0.9375rem]">
        {basis.nutrients.energy !== undefined ? fmt.energyNum(basis.nutrients.energy) : '?'}
        <span className="block small dim">{perText(basis, t)}</span>
      </span>
    </div>
  )
}

/** What was decided about a file, kept while the app is open: going back or choosing the file again asks nothing twice. */
const decided = new Map<string, { choices: LibraryChoices; picked: Record<string, PickFood> }>()
export const forgetAnswers = () => decided.clear()
/** a long list is for looking into, not for reading to the end */
const DRAWN = 200

export function LibraryPreview({ plan, fileKey, unreadable, extra, busy, onImport }: { plan: LibraryPlan; fileKey: string; /** files chosen along with it that say nothing */ unreadable: string[]; /** what else the chosen files bring (a diary) */ extra: number; busy: boolean; onImport: (choices: LibraryChoices) => void }) {
  const { t, fmt } = useApp()
  // it opens below the choosers, on a small phone out of sight
  const card = useRef<HTMLElement>(null)
  useEffect(() => {
    // newer browsers answer with a promise, which an effect must not return
    void card.current?.scrollIntoView({ block: 'start' })
  }, [])
  const [choices, setChoices] = useState<LibraryChoices>(() => decided.get(fileKey)?.choices ?? noChoices())
  const [picked, setPicked] = useState<Record<string, PickFood>>(() => decided.get(fileKey)?.picked ?? {})
  useEffect(() => {
    decided.set(fileKey, { choices, picked })
  }, [fileKey, choices, picked])
  const [open, setOpen] = useState<'recipes' | 'foods' | 'out' | 'ask' | null>(null)
  const [recipe, setRecipe] = useState<string | null>(null)
  // an ingredient tapped in its recipe; with `line`, one whose amount is missing
  const [again, setAgain] = useState<{ item: string; line?: string } | null>(null)

  const states = useMemo(() => plan.recipes.map((r) => ({ recipe: r, ...recipeState(plan, r, choices, picked) })), [plan, choices, picked])
  // what is left to ask: each ingredient once, however many recipes have it
  const questions = useMemo(() => {
    const out: Question[] = []
    const seen = new Set<string>()
    for (const s of states.filter((x) => x.state === 'open')) {
      if (!s.recipe.lines.length) out.push({ kind: 'recipe', recipe: s.recipe })
      s.lines.forEach((l, i) => {
        const line = s.recipe.lines[i]
        if (l.state === 'food' && !seen.has(line.item)) {
          seen.add(line.item)
          out.push({ kind: 'item', item: line.item })
        }
        if (l.state === 'amount') out.push({ kind: 'amount', line, food: l.food, recipe: s.recipe })
      })
    }
    return out
  }, [states])

  const suggested = questions.flatMap((q) => (q.kind === 'item' && suggestion(plan.items[q.item]) ? [q.item] : []))
  const complete = states.filter((s) => s.state === 'recipe' || s.state === 'food').length
  const waiting = states.filter((s) => s.state === 'open').length
  // ingredients that become foods of their own, with the file's numbers
  const fromRows = new Set(states.flatMap((s) => (s.state === 'recipe' ? s.lines.flatMap((l) => (l.state === 'ok' && l.food.id.startsWith('row:') ? [l.food.id] : [])) : []))).size
  const ready = complete + fromRows + plan.foods.length + extra
  const stays = plan.unread.length + plan.lookalikes.length + plan.have.length + (plan.more ?? 0)

  const setItem = (key: string, c: ItemChoice, food?: PickFood) => {
    if (food) setPicked((p) => ({ ...p, [food.id]: food }))
    setChoices((s) => ({ ...s, items: { ...s.items, [key]: c }, lines: Object.fromEntries(Object.entries(s.lines).filter(([id, v]) => v === 'out' || !plan.recipes.some((r) => r.lines.some((l) => l.id === id && l.item === key)))) }))
  }
  const setLine = (id: string, v: LibraryChoices['lines'][string]) => setChoices((s) => ({ ...s, lines: { ...s.lines, [id]: v } }))
  const setRecipeChoice = (key: string, v: 'food' | 'out' | null) =>
    setChoices((s) => {
      const rest = Object.fromEntries(Object.entries(s.recipes).filter(([k]) => k !== key))
      return { ...s, recipes: v ? { ...rest, [key]: v } : rest }
    })
  const takeAll = () => {
    setChoices((s) => ({ ...s, items: { ...s.items, ...Object.fromEntries(suggested.map((k) => [k, suggestion(plan.items[k])!])) } }))
  }
  function go() {
    // the certain matches go along too: what was shown is what is saved, and nothing is looked up twice
    const items = { ...choices.items }
    for (const it of Object.values(plan.items)) if (it.sure && it.food) items[it.key] ??= { use: 'food', id: it.food.id }
    onImport({ ...choices, items })
  }

  const status = (s: (typeof states)[number]) =>
    s.state === 'open' ? (s.open ? t('lib.openN', { n: s.open }) : t('lib.noLines')) : s.state === 'food' ? t('lib.asFoodOn') : s.state === 'out' ? t(choices.recipes[s.recipe.key] === 'out' ? 'lib.staysOut' : 'lib.allOut') : t('lib.readyOne')

  const askAgain = (a: { item: string; line?: string }): Question => {
    const q = a.line ? questions.find((x) => x.kind === 'amount' && x.line.id === a.line) : undefined
    return q ?? { kind: 'item', item: a.item }
  }
  const ask = again ? askAgain(again) : open === 'ask' ? questions[0] : undefined
  // the way out of the questions: the recipe they are about can come with its totals instead
  const instead = again || !ask ? undefined : ask.kind === 'amount' ? (ask.recipe.whole ? ask.recipe : undefined) : ask.kind === 'item' ? states.find((s) => s.state === 'open' && s.recipe.whole && s.recipe.lines.some((l) => l.item === ask.item))?.recipe : undefined
  const detail = states.find((s) => s.recipe.key === recipe)
  const diary = plan.unread.find((u) => u.reason.startsWith('diary'))
  const nothing = ready || waiting || plan.recipes.length ? null : plan.unread.some((u) => u.reason === 'noRows') ? t('lib.why.noRows') : diary ? t(`lib.why.${diary.reason}` as MessageKey, { name: diary.name }) : plan.unread.length ? t('lib.nothing') : t('import.nothingNew')

  return (
    <section ref={card} className="card scroll-mt-4" aria-labelledby="lib-h">
      <h2 id="lib-h" className="h-ic"><Icon name="checkCircle" />{t('lib.found')}</h2>
      {nothing && <p className="mt-1">{nothing}</p>}
      {unreadable.length > 0 && <p className="small miss mt-1">{t('import.unreadable', { files: unreadable.join(', ') })}</p>}
      {plan.energyAs && <p className="small muted mt-1">{t('lib.energyAs', { name: plan.energyAs.name, unit: plan.energyAs.unit })}</p>}
      {plan.ignored.length > 0 && <p className="small muted mt-1">{t('lib.ignored', { names: plan.ignored.slice(0, 8).join(', ') + (plan.ignored.length > 8 ? ', …' : '') })}</p>}
      <div className="sect-b !bg-surface-2 mt-3">
        {plan.recipes.length > 0 && <Row title={t('lib.recipes')} subtitle={waiting ? t('lib.waiting', { n: waiting }) : undefined} value={fmt.num(plan.recipes.length)} chevron onClick={() => setOpen('recipes')} />}
        {plan.foods.length > 0 && <Row title={t('lib.foods')} value={fmt.num(plan.foods.length)} chevron onClick={() => setOpen('foods')} />}
        {stays > 0 && <Row title={t('lib.staysOut')} value={fmt.num(stays)} chevron onClick={() => setOpen('out')} />}
      </div>
      {questions.length > 0 && <button className="btn primary mt-4" disabled={busy} onClick={() => setOpen('ask')}>{t('lib.check', { n: questions.length })}</button>}
      {(ready > 0 || !questions.length) && (
        <button className={'btn mt-2 ' + (questions.length ? 'plain' : 'primary mt-4')} disabled={busy || !ready} onClick={go}>
          {busy ? t('common.loading') : t(questions.length ? 'lib.goNow' : 'lib.go', { n: ready })}
        </button>
      )}
      {waiting > 0 && ready > 0 && <p className="small muted mt-2">{t('lib.later')}</p>}

      <Sheet open={open === 'recipes'} onClose={() => { setOpen(null); setRecipe(null) }} title={t('lib.recipes')} full>
        <section className="sect-b">
          {states.map((s) => (
            <button key={s.recipe.key} type="button" className="lrow tap" onClick={() => setRecipe(s.recipe.key)}>
              <span className="lrow-m">
                <span className="lrow-t clamp2">{s.recipe.name}</span>
                <span className="lrow-s"><span className={s.state === 'open' ? 'miss' : ''}>{status(s)}</span> · {t('lib.portions', { n: fmt.num(s.recipe.portions, 1) })}</span>
              </span>
              <span className="lrow-c"><Icon name="chevronRight" /></span>
            </button>
          ))}
        </section>
      </Sheet>

      <Sheet open={!!detail} onClose={() => setRecipe(null)} title={detail?.recipe.name} full>
        {detail && (
          <>
            <p className="small muted mb-2">{[t('lib.portions', { n: fmt.num(detail.recipe.portions, 1) }), detail.recipe.cookedWeightG ? `${t('recipe.cookedWeight')}: ${fmt.num(detail.recipe.cookedWeightG)}` : '', status(detail)].filter(Boolean).join(' · ')}</p>
            {detail.recipe.lines.length > 0 && (
              <section className="sect-b mb-3">
                {detail.recipe.lines.map((l, i) => {
                  const s = detail.lines[i]
                  return (
                    <button key={l.id} type="button" className="lrow tap" onClick={() => (choices.lines[l.id] === 'out' ? setChoices((c) => ({ ...c, lines: Object.fromEntries(Object.entries(c.lines).filter(([id]) => id !== l.id)) })) : setAgain({ item: l.item, line: s.state === 'amount' ? l.id : undefined }))}>
                      <span className="lrow-m">
                        <span className="lrow-t clamp2">{l.name}</span>
                        <span className={'lrow-s clamp2' + (s.state === 'food' || s.state === 'amount' ? ' miss' : '')}>{s.state === 'ok' ? s.food.name : s.state === 'out' ? t('lib.staysOut') : s.state === 'amount' ? t('recipe.setAmount') : t('lib.which')}</span>
                      </span>
                      <span className="lrow-v num text-[0.9375rem]">{said(l, t, fmt)}</span>
                    </button>
                  )
                })}
              </section>
            )}
            <RecipeChoice recipe={detail.recipe} choice={choices.recipes[detail.recipe.key]} complete={detail.state === 'recipe'} onChoose={(v) => setRecipeChoice(detail.recipe.key, v)} />
          </>
        )}
      </Sheet>

      <Sheet open={open === 'foods'} onClose={() => setOpen(null)} title={t('lib.foods')} full>
        <section className="sect-b">
          {plan.foods.slice(0, DRAWN).map((f) => <FoodLine key={f.key} name={f.name} basis={f.basis} note={f.brand ?? undefined} />)}
        </section>
        {plan.foods.length > DRAWN && <p className="small muted text-center">{t('lib.more', { n: fmt.num(plan.foods.length - DRAWN) })}</p>}
      </Sheet>

      <Sheet open={open === 'out'} onClose={() => setOpen(null)} title={t('lib.staysOut')} full>
        <section className="sect-b">
          {plan.unread.map((u, i) => <Row key={`u${i}`} title={u.name || t('lib.row', { n: u.row })} subtitle={`${t(`lib.why.${u.reason}` as MessageKey, { cell: u.cell ?? '', name: u.name })}${u.name ? ` · ${t('lib.row', { n: u.row })}` : ''}`} />)}
          {plan.lookalikes.map((n) => <Row key={`l${n}`} title={n} subtitle={t('lib.lookalike')} />)}
          {plan.have.map((n, i) => <Row key={`h${i}`} title={n} subtitle={t('lib.have')} />)}
        </section>
        {!!plan.more && <p className="small muted text-center">{t('lib.more', { n: fmt.num(plan.more) })}</p>}
      </Sheet>

      <Sheet open={!!ask} onClose={() => { if (again) setAgain(null); else setOpen(null) }} title={ask && t(ask.kind === 'amount' ? 'lib.howMuch' : ask.kind === 'recipe' ? 'lib.noLines' : 'lib.which')}>
        {ask?.kind === 'item' && (
          <ItemQuestion
            key={ask.item}
            plan={plan}
            item={ask.item}
            current={itemFood(plan.items[ask.item], choices, picked)}
            onChoose={(c, food) => { setItem(ask.item, c, food); setAgain(null) }}
          />
        )}
        {ask?.kind === 'amount' && <AmountQuestion key={ask.line.id + ask.food.id} line={ask.line} food={ask.food} onAmount={(v) => { setLine(ask.line.id, v); setAgain(null) }} onOther={() => setAgain({ item: ask.line.item })} />}
        {ask?.kind === 'recipe' && (
          <>
            <p className="mb-3">{ask.recipe.name}</p>
            <RecipeChoice recipe={ask.recipe} onChoose={(v) => setRecipeChoice(ask.recipe.key, v)} />
          </>
        )}
        {instead && <button className="btn plain" onClick={() => setRecipeChoice(instead.key, 'food')}>{t('lib.asFoodNamed', { name: instead.name })}</button>}
        {!again && suggested.length > 1 && <button className="btn plain" onClick={takeAll}>{t('lib.takeAll', { n: suggested.length })}</button>}
        {!again && questions.length > 1 && <p className="small muted text-center mt-1">{t('lib.left', { n: questions.length })}</p>}
      </Sheet>
    </section>
  )
}

/** Keep a recipe as one food with the file's totals, or leave it out; and the way back from both. */
function RecipeChoice({ recipe, choice, complete = false, onChoose }: { recipe: LibraryRecipe; choice?: 'food' | 'out'; complete?: boolean; onChoose: (v: 'food' | 'out' | null) => void }) {
  const { t, fmt } = useApp()
  if (choice) return <button className="btn" onClick={() => onChoose(null)}>{t('lib.asRecipe')}</button>
  return (
    <>
      {recipe.whole && !complete && (
        <>
          <button className="btn tinted" onClick={() => onChoose('food')}>{t('lib.asFood')}</button>
          <p className="small muted mt-2 mb-3">{t('lib.asFoodSub', { energy: portionEnergy(recipe.whole, fmt) })}</p>
        </>
      )}
      <button className="btn plain" onClick={() => onChoose('out')}>{t('lib.recipeOut')}</button>
    </>
  )
}

function ItemQuestion({ plan, item, current, onChoose }: { plan: LibraryPlan; item: string; current: PickFood | 'out' | null; onChoose: (c: ItemChoice, food?: PickFood) => void }) {
  const { t, fmt } = useApp()
  const [picking, setPicking] = useState(false)
  const it = plan.items[item]
  const uses = plan.recipes.flatMap((r) => r.lines.filter((l) => l.item === item).map((l) => ({ recipe: r.name, amount: said(l, t, fmt) })))
  const row = it.row
  const first = it.sure ? 'food' : (suggestion(it)?.use ?? null)
  const food = current && current !== 'out' && !current.id.startsWith('row:') ? current : it.food
  const useRow = row && (
    <button className={'btn mb-3 ' + (first === 'row' ? 'primary' : 'tinted')} onClick={() => onChoose({ use: 'row' })}>
      {t('lib.useRow', { energy: `${row.nutrients.energy !== undefined ? fmt.energy(row.nutrients.energy) : '?'} ${perText(row, t)}` })}
    </button>
  )
  return (
    <>
      <p className="text-[1.0625rem] font-semibold">{[it.name, it.brand].filter(Boolean).join(', ')}</p>
      <p className="small muted clamp2 mb-3">{uses.slice(0, 3).map((u) => [u.amount, u.recipe].filter(Boolean).join(' · ')).join('; ')}{uses.length > 3 ? ` +${uses.length - 3}` : ''}</p>
      {first === 'row' && useRow}
      {food && (
        <>
          <span className="sect-t">{t(food === it.food && !it.sure ? 'lib.closest' : 'lib.chosen')}</span>
          <section className="sect-b !bg-surface-2 mb-3"><FoodLine name={food.name} basis={food.basis} note={food.brand ?? undefined} /></section>
          <button className={'btn mb-2 ' + (first === 'food' ? 'primary' : 'tinted')} onClick={() => onChoose({ use: 'food', id: food.id }, food)}>{t('lib.yes')}</button>
        </>
      )}
      {first !== 'row' && useRow}
      <button className={'btn mb-2 ' + (first ? '' : 'primary')} onClick={() => setPicking(true)}>{t(food ? 'lib.pickOther' : 'lib.pick')}</button>
      <button className="btn plain" onClick={() => onChoose({ use: 'out' })}>{t('lib.leaveOut')}</button>
      <FoodPicker
        open={picking}
        onClose={() => setPicking(false)}
        initialQuery={it.name}
        scan
        onPick={(f) => {
          setPicking(false)
          onChoose({ use: 'food', id: f.id }, { id: f.id, name: f.name, brand: f.brand, basis: sheetFoodFromFood(f).basis })
        }}
      />
    </>
  )
}

function AmountQuestion({ line, food, onAmount, onOther }: { line: LibraryLine; food: PickFood; onAmount: (v: { amount: number; unit: string } | 'out') => void; onOther: () => void }) {
  const { t, fmt, user } = useApp()
  const units = unitOptions(food.basis, t, user.unitSystem === 'imperial')
  const [amount, setAmount] = useState<number | null>(null)
  const [unit, setUnit] = useState(units[0]?.value ?? 'g')
  const inFile = said(line, t, fmt)
  return (
    <>
      <p className="text-[1.0625rem] font-semibold">{line.name}</p>
      <p className="small muted mb-3">{[inFile && t('lib.inFile', { amount: inFile }), food.name].filter(Boolean).join(' · ')}</p>
      <div className="flex gap-2 mb-3">
        <NumberInput className="field on2" value={amount} onChange={setAmount} ariaLabel={t('food.amount')} autoFocus />
        <select className="field on2" value={unit} aria-label={t('food.unit')} onChange={(e) => setUnit(e.target.value)}>
          {units.map((u) => <option key={u.value} value={u.value}>{u.label}</option>)}
        </select>
      </div>
      {!!amount && amount > MAX_AMOUNT && <p className="small miss mb-3" role="alert">{t('lib.amountMax', { n: fmt.num(MAX_AMOUNT) })}</p>}
      <button className="btn primary mb-2" disabled={!amount || !fits(food.basis, amount, unit)} onClick={() => onAmount({ amount: amount!, unit })}>{t('common.save')}</button>
      <button className="btn mb-2" onClick={onOther}>{t('lib.pickOther')}</button>
      <button className="btn plain" onClick={() => onAmount('out')}>{t('lib.leaveOut')}</button>
    </>
  )
}
