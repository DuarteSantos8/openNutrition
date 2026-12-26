import { beforeEach, describe, expect, it, vi } from 'vitest'
import { daySeen, enqueue, entryPreview, foodSent, foodWaiting, nextTick, overlay, pendingOps, queueable, setOutboxUser, type Op } from '@/lib/client/outbox'
import type { Day } from '@/lib/client/types'

const totals = (energy: number) => ({ totals: { energy }, flags: {}, missing: {}, count: energy ? 1 : 0 })
const entry = (id: string, meal: string, energy: number, amount = 100) => ({ id, date: '2026-05-01', mealSlot: meal, name: id, brand: null, amount, unit: 'g', nutrients: { energy }, nutrientFlags: {} })
const day = (): Day =>
  ({
    date: '2026-05-01',
    meals: [{ id: 'breakfast', name: 'Frühstück', entries: [entry('oats', 'breakfast', 300)], subtotal: totals(300) }],
    drinks: { entries: [], ml: 0, subtotal: totals(0) },
    supplementIntakes: [],
    totals: { food: totals(300), supplements: { totals: { protein: 5 }, flags: {}, missing: {}, count: 1 }, combined: totals(300) },
    possibleDoubleCount: [],
  }) as unknown as Day
const op = (o: Partial<Op>): Op => ({ id: crypto.randomUUID(), method: 'POST', path: '/api/v1/diary/entries', at: Date.now(), ...o })
const view = () => overlay('/api/v1/diary/2026-05-01', day()) as Day

let n = 0
beforeEach(() => setOutboxUser(`u${++n}`)) // a fresh, empty queue per test

describe('offline outbox', () => {
  it('knows that food waits for a day, so a copy that cannot be shown yet is not offered twice', () => {
    expect(foodWaiting('2026-05-01')).toBe(false)
    const water = { date: '2026-05-01', mealSlot: 'drinks', amount: 250, unit: 'ml', snapshot: { name: 'Wasser', basisUnit: 'ml', nutrients: { energy: 0 } } }
    enqueue(op({ body: water, preview: entryPreview(water) }))
    expect(foodWaiting('2026-05-01')).toBe(false)
    enqueue(op({ path: '/api/v1/diary/copy', body: { fromDate: '2026-04-30', toDate: '2026-05-01', fromMeal: 'lunch', toMeal: 'dinner' } }))
    expect([foodWaiting('2026-05-01'), foodWaiting('2026-05-01', 'dinner'), foodWaiting('2026-05-01', 'lunch'), foodWaiting('2026-05-02')]).toEqual([true, true, false, false])
    enqueue(op({ path: '/api/v1/diary/copy', body: { fromDate: '2026-04-30', toDate: '2026-05-01' } }))
    expect(foodWaiting('2026-05-01', 'lunch')).toBe(true)
  })

  it('food on its way, or arrived after the day was asked for, still counts as waiting', () => {
    const copy = { path: '/api/v1/diary/copy', body: { fromDate: '2026-04-30', toDate: '2026-05-01', fromMeal: 'lunch', toMeal: 'lunch' } }
    const state = () => [foodWaiting('2026-05-01'), foodWaiting('2026-05-01', 'lunch'), foodWaiting('2026-05-01', 'dinner')]
    const done = foodSent(copy)
    expect(state()).toEqual([true, true, false])
    const early = nextTick() // the day asked for while the copy is still out
    done(true)
    daySeen('2026-05-01', early)
    expect(state()).toEqual([true, true, false])
    daySeen('2026-05-02', nextTick())
    expect(foodWaiting('2026-05-01')).toBe(true)
    daySeen('2026-05-01', nextTick())
    expect(state()).toEqual([false, false, false])
    foodSent(copy)(false) // refused, or waiting in the queue now
    expect(foodWaiting('2026-05-01')).toBe(false)
  })

  it('shows a queued entry in its day with the totals updated, supplements kept on top', () => {
    const body = { date: '2026-05-01', mealSlot: 'drinks', amount: 250, unit: 'ml', snapshot: { name: 'Wasser', basisUnit: 'ml', nutrients: { energy: 0 } } }
    const r = enqueue(op({ body, preview: entryPreview(body) })) as { queued: boolean; entry: { id: string } }
    expect(r.queued).toBe(true)
    const v = view()
    expect(v.drinks.ml).toBe(250)
    expect(v.drinks.entries[0].pending).toBe(true)
    const body2 = { date: '2026-05-01', mealSlot: 'lunch', foodId: 'x', amount: 150, unit: 'g' }
    enqueue(op({ body: body2, preview: entryPreview(body2, { name: 'Reis', nutrients: { energy: 195 } }) }))
    const v2 = view()
    expect(v2.meals.find((m) => m.id === 'lunch')?.entries[0].name).toBe('Reis')
    expect(v2.totals.food.totals.energy).toBe(495)
    expect(v2.totals.combined.totals.protein).toBe(5)
    // another day is untouched
    const other = { ...day(), date: '2026-05-02' }
    expect(overlay('/api/v1/diary/2026-05-02', other)).toBe(other)
  })

  it('a copy of a waiting copy, and a change to one, come after it and not from the entry it was made of', () => {
    enqueue(op({ id: 'c1', path: '/api/v1/diary/entries/oats/duplicate', body: {}, preview: { kind: 'duplicate', id: 'oats' } }))
    enqueue(op({ id: 'c2', path: '/api/v1/diary/entries/pending:c1/duplicate', body: {}, preview: { kind: 'duplicate', id: 'pending:c1' } }))
    enqueue(op({ id: 'e1', method: 'PATCH', path: '/api/v1/diary/entries/pending:c1', body: { amount: 200, unit: 'g' }, preview: { kind: 'patch', id: 'pending:c1' } as never }))
    expect(pendingOps().map((o) => o.path)).toEqual(['/api/v1/diary/entries/oats/duplicate', '/api/v1/diary/entries/pending:c1/duplicate', '/api/v1/diary/entries/pending:c1'])
    expect(view().meals[0].entries.length).toBe(3)
  })

  it('a duplicate that is still waiting can be taken back', () => {
    const r = enqueue(op({ path: '/api/v1/diary/entries/oats/duplicate', body: {}, preview: { kind: 'duplicate', id: 'oats' } })) as { entry: { id: string } }
    expect(view().totals.food.totals.energy).toBe(600)
    enqueue(op({ method: 'DELETE', path: `/api/v1/diary/entries/${encodeURIComponent(r.entry.id)}` }))
    expect(pendingOps()).toHaveLength(0)
    expect(view().totals.food.totals.energy).toBe(300)
  })

  it('deleting or changing an entry that is still waiting changes the queue, not the server', () => {
    const body = { date: '2026-05-01', mealSlot: 'lunch', foodId: 'x', amount: 100, unit: 'g' }
    const r = enqueue(op({ body, preview: entryPreview(body, { name: 'Reis', nutrients: { energy: 130 } }) })) as { entry: { id: string } }
    enqueue(op({ method: 'PATCH', path: `/api/v1/diary/entries/${encodeURIComponent(r.entry.id)}`, body: { amount: 200, unit: 'g' } }))
    expect(pendingOps()).toHaveLength(1)
    expect((pendingOps()[0].body as { amount: number }).amount).toBe(200)
    expect(view().totals.food.totals.energy).toBe(560)
    enqueue(op({ path: `/api/v1/diary/entries/${encodeURIComponent(r.entry.id)}/duplicate`, body: {} }))
    expect(pendingOps()).toHaveLength(2)
    enqueue(op({ method: 'DELETE', path: `/api/v1/diary/entries/${encodeURIComponent(r.entry.id)}` }))
    expect(pendingOps()).toHaveLength(1)
  })

  it('a queued delete hides a synced entry; a queued duplicate copies it', () => {
    enqueue(op({ method: 'POST', path: '/api/v1/diary/entries/oats/duplicate', body: {}, preview: { kind: 'duplicate', id: 'oats' } }))
    expect(view().meals[0].entries).toHaveLength(2)
    expect(view().totals.food.totals.energy).toBe(600)
    enqueue(op({ method: 'DELETE', path: '/api/v1/diary/entries/oats', preview: { kind: 'remove', id: 'oats' } }))
    expect(view().meals[0].entries.map((e) => e.pending)).toEqual([true])
  })

  it('a queued supplement dose shows as taken', () => {
    enqueue(op({ path: '/api/v1/intakes', body: {}, preview: { kind: 'intake', date: '2026-05-01', supplementId: 's1', time: '08:00' } }))
    const stack = { items: [{ supplementId: 's1', today: { doses: [{ time: '08:00', servings: 1, taken: false }, { time: '20:00', servings: 1, taken: false }], intakeCount: 0 } }] }
    const v = overlay('/api/v1/stack?date=2026-05-01', stack) as typeof stack
    expect(v.items[0].today.doses.map((d) => d.taken)).toEqual([true, false])
  })

  it('a drink queued as servings or dl already counts toward the water goal', () => {
    const can = { name: 'Mineral', basisUnit: 'serving', nutrients: {}, servings: [{ id: 'c', label: 'can', quantity: 330, unit: 'ml' }], defaultServingId: 'c' }
    expect(entryPreview({ date: '2026-05-01', mealSlot: 'drinks', amount: 2, unit: 'serving', snapshot: can })).toMatchObject({ ml: 660 })
    expect(entryPreview({ date: '2026-05-01', mealSlot: 'drinks', amount: 3, unit: 'dl', custom: { name: 'Tee', nutrients: {} } })).toMatchObject({ ml: 300 })
  })
})

describe('sending', () => {
  it('a pending entry deleted while it is being sent: nothing else is lost, the delete follows with the real id', async () => {
    const { flush } = await import('@/lib/client/outbox')
    const calls: string[] = []
    let releaseFirst: () => void = () => {}
    const firstDone = new Promise<void>((r) => (releaseFirst = r))
    const fetchMock = vi.fn(async (path: string, init: RequestInit) => {
      calls.push(`${init.method} ${path}`)
      if (calls.length === 1) await firstDone
      return new Response(JSON.stringify(path === '/api/v1/diary/entries' ? { entry: { id: 'srv-a' } } : { ok: true }), { status: 201 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const body = { date: '2026-05-01', mealSlot: 'drinks', amount: 250, unit: 'ml', snapshot: { name: 'Wasser', basisUnit: 'ml', nutrients: { energy: 0 } } }
    const a = enqueue(op({ body, preview: entryPreview(body) })) as { entry: { id: string } }
    enqueue(op({ path: '/api/v1/body-weights', body: { date: '2026-05-01', weightKg: 80 } }))
    const sending = flush(true)
    await new Promise((r) => setTimeout(r, 10)) // the first request is on its way
    enqueue(op({ method: 'DELETE', path: `/api/v1/diary/entries/${encodeURIComponent(a.entry.id)}`, preview: { kind: 'remove', id: a.entry.id } }))
    releaseFirst()
    await sending
    expect(calls).toEqual(['POST /api/v1/diary/entries', 'POST /api/v1/body-weights', 'DELETE /api/v1/diary/entries/srv-a'])
    expect(pendingOps()).toHaveLength(0)
    vi.unstubAllGlobals()
  })
})

describe('a saved meal logged offline', () => {
  it('may wait, and its line counts as that meal for the plan', () => {
    const path = '/api/v1/saved-meals/m1/log'
    expect(queueable('POST', path)).toBe(true)
    const p = entryPreview({ date: '2026-05-01', mealSlot: 'lunch', amount: 1, unit: 'serving' }, { name: 'Usual lunch', nutrients: { energy: 500 } })
    enqueue(op({ path, body: {}, preview: p?.kind === 'entry' ? { ...p, savedMealId: 'm1' } : p }))
    expect(view().meals.find((m) => m.id === 'lunch')?.entries[0]).toMatchObject({ name: 'Usual lunch', savedMealId: 'm1', pending: true })
    expect(view().totals.food.totals.energy).toBe(800)
  })
  it('deleting its line while it is being sent deletes every entry it became', async () => {
    const { flush } = await import('@/lib/client/outbox')
    let releaseFirst = () => {}
    const first = new Promise<void>((r) => (releaseFirst = r))
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '')
      calls.push(`${init.method} ${path}`)
      if (path.endsWith('/log')) await first
      return new Response(JSON.stringify(path.endsWith('/log') ? { entries: [{ id: 'srv-1' }, { id: 'srv-2' }] } : { ok: true }), { status: path.endsWith('/log') ? 201 : 200 })
    }))
    const p = entryPreview({ date: '2026-05-01', mealSlot: 'lunch', amount: 1, unit: 'serving' }, { name: 'Usual lunch', nutrients: { energy: 500 } })
    const a = enqueue(op({ path: '/api/v1/saved-meals/m1/log', body: {}, preview: p })) as { entry: { id: string } }
    const sending = flush(true)
    await new Promise((r) => setTimeout(r, 10))
    enqueue(op({ method: 'DELETE', path: `/api/v1/diary/entries/${encodeURIComponent(a.entry.id)}`, preview: { kind: 'remove', id: a.entry.id } }))
    releaseFirst()
    await sending
    expect(calls).toEqual(['POST /api/v1/saved-meals/m1/log', 'DELETE /api/v1/diary/entries/srv-1', 'DELETE /api/v1/diary/entries/srv-2'])
    expect(pendingOps()).toHaveLength(0)
    vi.unstubAllGlobals()
  })
  it('Undo after it has been sent takes back every entry it became', async () => {
    const { flush } = await import('@/lib/client/outbox')
    const calls: string[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '')
      calls.push(`${init.method} ${path}`)
      return new Response(JSON.stringify(path.endsWith('/log') ? { entries: [{ id: 'srv-1' }, { id: 'srv-2' }] } : { ok: true }), { status: 200 })
    }))
    const p = entryPreview({ date: '2026-05-01', mealSlot: 'lunch', amount: 1, unit: 'serving' }, { name: 'Usual lunch', nutrients: { energy: 500 } })
    const a = enqueue(op({ path: '/api/v1/saved-meals/m1/log', body: {}, preview: p })) as { entry: { id: string } }
    await flush(true)
    enqueue(op({ method: 'DELETE', path: `/api/v1/diary/entries/${encodeURIComponent(a.entry.id)}`, preview: { kind: 'remove', id: a.entry.id } }))
    await flush(true)
    expect(calls).toEqual(['POST /api/v1/saved-meals/m1/log', 'DELETE /api/v1/diary/entries/srv-1', 'DELETE /api/v1/diary/entries/srv-2'])
    vi.unstubAllGlobals()
  })
})

describe('the answer got lost on the way', () => {
  // the server keeps the first version of a key and answers every repeat with it
  function server() {
    const stored = new Map<string, { id: string; amount: number }>()
    const calls: string[] = []
    let lose = true
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '')
      const key = (init.headers as Record<string, string>)['idempotency-key']
      calls.push(`${init.method} ${path}`)
      const body = init.body ? (JSON.parse(String(init.body)) as { amount: number }) : { amount: 0 }
      let e = stored.get(key)
      if (init.method === 'POST' && !e) stored.set(key, (e = { id: `srv-${stored.size + 1}`, amount: body.amount }))
      if (init.method === 'PATCH') for (const x of stored.values()) if (path.endsWith(x.id)) x.amount = body.amount
      if (init.method === 'DELETE') for (const [k, x] of stored) if (path.endsWith(x.id)) stored.delete(k)
      if (lose) throw new TypeError('network')
      return new Response(JSON.stringify({ entry: e }), { status: 201 })
    }))
    return { stored, calls, back: () => (lose = false) }
  }
  const body = { date: '2026-05-01', mealSlot: 'lunch', foodId: 'x', amount: 100, unit: 'g' }
  const at = (id: string) => `/api/v1/diary/entries/${encodeURIComponent(id)}`

  it('an entry deleted before the repeat does not come back', async () => {
    const [{ flush }, { api }] = [await import('@/lib/client/outbox'), await import('@/lib/client/api')]
    const s = server()
    const a = await api<{ entry: { id: string } }>('/api/v1/diary/entries', { body, hint: { name: 'Reis', nutrients: { energy: 130 } } })
    expect(s.stored.size).toBe(1) // it did arrive
    expect(view().totals.food.totals.energy).toBe(430)
    await api(at(a.entry.id), { method: 'DELETE' })
    expect(view().totals.food.totals.energy).toBe(300)
    s.back()
    await flush(true)
    expect(s.stored.size).toBe(0)
    expect(pendingOps()).toHaveLength(0)
    vi.unstubAllGlobals()
  })
  it.each([[502, '<html>Bad gateway</html>'], [504, ''], [522, 'error code: 522']])('a proxy says %i while the server restarts: the entry waits and is there once', async (status, page) => {
    const [{ flush }, { api }] = [await import('@/lib/client/outbox'), await import('@/lib/client/api')]
    const s = server()
    const real = fetch
    let away = true
    // the first try did reach the server, only its answer was replaced
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      if (!away) return real(url, init)
      await real(url, init).catch(() => {})
      return new Response(page, { status })
    })
    const a = await api<{ queued?: boolean }>('/api/v1/diary/entries', { body, hint: { name: 'Reis', nutrients: { energy: 130 } } })
    expect(a.queued).toBe(true)
    expect(view().totals.food.totals.energy).toBe(430)
    await flush(true)
    expect(pendingOps()).toHaveLength(1)
    away = false
    s.back()
    await flush(true)
    expect(s.stored.size).toBe(1)
    expect(pendingOps()).toHaveLength(0)
    vi.unstubAllGlobals()
  })
  it('a corrected amount is not lost, also when the repeat failed too', async () => {
    const [{ flush }, { api }] = [await import('@/lib/client/outbox'), await import('@/lib/client/api')]
    const s = server()
    const a = await api<{ entry: { id: string } }>('/api/v1/diary/entries', { body, hint: { name: 'Reis', nutrients: { energy: 130 } } })
    await flush(true)
    await api(at(a.entry.id), { method: 'PATCH', body: { amount: 200, unit: 'g' } })
    expect(view().totals.food.totals.energy).toBe(560)
    s.back()
    await flush(true)
    expect([...s.stored.values()]).toEqual([{ id: 'srv-1', amount: 200 }])
    expect(pendingOps()).toHaveLength(0)
    vi.unstubAllGlobals()
  })
})

describe('a day or meal copied offline', () => {
  const copy = () => enqueue(op({ path: '/api/v1/diary/copy', body: { fromDate: '2026-04-30', toDate: '2026-05-01' } })) as { queued: boolean; entry: { id: string } }
  const undo = (id: string) => enqueue(op({ method: 'DELETE', path: `/api/v1/diary/entries/${encodeURIComponent(id)}` }))

  it('Undo while it waits: it is never sent', () => {
    const a = copy()
    const b = copy()
    undo(a.entry.id)
    expect(pendingOps().map((o) => `pending:${o.id}`)).toEqual([b.entry.id])
  })

  it('Undo after it has arrived takes back all of it, and nothing when there was nothing to copy', async () => {
    const { flush } = await import('@/lib/client/outbox')
    const calls: string[] = []
    let entries = [{ id: 'srv-1' }, { id: 'srv-2' }, { id: 'srv-3' }]
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const path = String(url).replace(/^https?:\/\/[^/]+/, '')
      calls.push(`${init.method} ${path.replace('/api/v1/diary/', '')}`)
      return new Response(JSON.stringify(path.endsWith('/copy') ? { entries } : { ok: true }), { status: path.endsWith('/copy') ? 201 : 200 })
    }))
    const a = copy()
    await flush(true)
    undo(a.entry.id)
    await flush(true)
    expect(calls).toEqual(['POST copy', 'DELETE entries/srv-1', 'DELETE entries/srv-2', 'DELETE entries/srv-3'])
    entries = []
    const b = copy()
    await flush(true)
    undo(b.entry.id)
    await flush(true)
    expect(calls).toHaveLength(5)
    expect(pendingOps()).toHaveLength(0)
  })
})

describe('one write the server cannot save', () => {
  const NAMES = ['bad', 'good', 'last']
  const own500 = () => Response.json({ error: { code: 'internal', message: 'x' } }, { status: 500 })
  async function run(answer: (path: string, body: { name?: string }) => Response, fill: () => void) {
    const { flush } = await import('@/lib/client/outbox')
    const seen: string[] = []
    vi.stubGlobal('fetch', async (url: string, init: { method: string; body?: string }) => {
      const body = init.body ? JSON.parse(init.body) : {}
      seen.push(`${init.method} ${String(url).replace(/^.*\/api\/v1/, '')} ${body.name ?? ''}`.trim())
      return answer(String(url), body)
    })
    fill()
    await flush(true)
    vi.unstubAllGlobals()
    return seen
  }
  const add = (name: string, id: string = crypto.randomUUID()) => enqueue(op({ id, body: { name, date: '2026-05-01', mealSlot: 'lunch' } }))
  const bad = (_: string, b: { name?: string }) => (b.name === 'bad' ? own500() : Response.json({ entry: { id: `real-${b.name}` } }, { status: 201 }))

  it('stays in the queue and lets the others through', async () => {
    const seen = await run(bad, () => NAMES.forEach((x) => add(x)))
    expect(seen).toEqual(NAMES.map((x) => `POST /diary/entries ${x}`))
    expect(pendingOps().map((o) => (o.body as { name: string }).name)).toEqual(['bad'])
  })

  it('a server that saves nothing at all is left alone after a few, and nothing is lost', async () => {
    const seen = await run(own500, () => Array.from({ length: 20 }, (_, i) => add(`n${i}`)))
    expect(seen).toEqual(['n0', 'n1', 'n2', 'n19'].map((x) => `POST /diary/entries ${x}`))
    expect(pendingOps().length).toBe(20)
  })

  it('several bad ones at the front do not keep the rest', async () => {
    await run(bad, () => ['bad', 'bad', 'bad', 'bad2', 'good', 'last'].forEach((x) => add(x)))
    expect(pendingOps().map((o) => (o.body as { name: string }).name)).toEqual(['bad', 'bad', 'bad'])
  })

  // each: the first write fails once, the server is well again for the rest
  const E = '/api/v1/diary/entries'
  const COPY = '/api/v1/diary/copy'
  it.each([
    ['a changed entry and its deletion', [['PATCH', `${E}/a`], ['DELETE', `${E}/a`]], 1],
    ['an entry and a copy of its day', [['POST', E], ['POST', COPY]], 1],
    ['a copy of a day and what is logged after it', [['POST', COPY], ['POST', E], ['DELETE', `${E}/a`], ['POST', '/api/v1/saved-meals/m/log']], 1],
    ['a deleted dose and its Undo', [['DELETE', '/api/v1/intakes/x'], ['POST', '/api/v1/intakes']], 1],
    ['the start of a fast and its end', [['POST', '/api/v1/fasts'], ['POST', '/api/v1/fasts/end?tz=Europe%2FZurich']], 1],
    ['the end of a fast and the next start', [['POST', '/api/v1/fasts/end?tz=Europe%2FZurich'], ['POST', '/api/v1/fasts']], 1],
    ['two weights', [['POST', '/api/v1/body-weights'], ['POST', '/api/v1/body-weights']], 1],
    ['a weight and food', [['POST', '/api/v1/body-weights'], ['POST', E], ['POST', COPY]], 3],
    ['an entry and a change to another one', [['POST', E], ['PATCH', `${E}/a`], ['DELETE', `${E}/b`]], 3],
  ] as [string, [string, string][], number][])('%s', async (_, writes, sent) => {
    let first = true
    const seen = await run(
      () => {
        if (!first) return Response.json({}, { status: 200 })
        first = false
        return own500()
      },
      () => writes.forEach(([method, path]) => enqueue(op({ method, path, body: {} }))),
    )
    expect(seen.length).toBe(sent)
    expect(pendingOps().length).toBe(writes.length - sent + 1)
  })

  it('what follows a write that was tried waits for it, and none of it is dropped', async () => {
    await run(bad, () => add('bad', 'b'))
    const seen = await run(bad, () => {
      add('good', 'g')
      enqueue(op({ id: 'dup', path: '/api/v1/diary/entries/pending:b/duplicate', body: {} }))
    })
    expect(seen).toEqual(['POST /diary/entries bad', 'POST /diary/entries good'])
    expect(pendingOps().map((o) => o.id)).toEqual(['b', 'dup'])
  })
})
