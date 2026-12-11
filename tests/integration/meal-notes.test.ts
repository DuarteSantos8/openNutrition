import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { call, freshDb, signUp } from '../helpers'
import { PUT as putNote } from '@/app/api/v1/diary/[date]/note/[meal]/route'
import { GET as getDay } from '@/app/api/v1/diary/[date]/route'
import { GET as exportAll } from '@/app/api/v1/me/export/route'

let h: Awaited<ReturnType<typeof freshDb>>
let noa: Awaited<ReturnType<typeof signUp>>
let eli: Awaited<ReturnType<typeof signUp>>
beforeAll(async () => {
  h = await freshDb()
  noa = await signUp('noa')
  eli = await signUp('eli')
})
afterAll(() => h.close())

const D = '2026-10-16'
type Meal = { id: string; note: string | null }
const notes = async (who: typeof noa, date = D) => ((await call(getDay, 'GET', '/x', { cookie: who.cookie, params: { date } })).json.meals as Meal[]).filter((m) => m.note).map((m) => [m.id, m.note])
const put = (who: typeof noa, meal: string, text: string, date = D) => call(putNote, 'PUT', '/x', { cookie: who.cookie, params: { date, meal }, body: { text } })

describe('meal notes', () => {
  it('one per meal and day: write, rewrite, show on its meal, keep it private', async () => {
    expect(await notes(noa)).toEqual([])
    expect((await put(noa, 'lunch', '  pasta, a salad  ')).json.note).toBe('pasta, a salad')
    await put(noa, 'lunch', 'pasta, a salad, coffee')
    await put(noa, 'dinner', 'pizza')
    expect(await notes(noa)).toEqual([['lunch', 'pasta, a salad, coffee'], ['dinner', 'pizza']])
    expect(await notes(noa, '2026-10-17')).toEqual([])
    expect(await notes(eli)).toEqual([])
  })
  it('adds nothing to the day and reaches the export', async () => {
    const day = (await call(getDay, 'GET', '/x', { cookie: noa.cookie, params: { date: D } })).json
    expect(day.totals.combined.totals).toEqual({})
    const ex = (await call(exportAll, 'GET', '/x', { cookie: noa.cookie })).json
    expect((ex.mealNotes ?? ex.data?.mealNotes).map((n: { mealSlot: string }) => n.mealSlot).sort()).toEqual(['dinner', 'lunch'])
  })
  it('stays visible when its meal was since removed from settings', async () => {
    await put(noa, 'second-breakfast', 'toast')
    expect(await notes(noa)).toContainEqual(['second-breakfast', 'toast'])
  })
  it('an empty note removes it; nonsense is refused', async () => {
    await put(noa, 'lunch', '')
    expect((await notes(noa)).map(([m]) => m)).not.toContain('lunch')
    expect((await put(noa, 'lunch', 'x', 'soon')).status).toBe(400)
    expect((await put(noa, 'Not A Meal', 'x')).status).toBe(400)
    expect((await put(noa, 'lunch', 'x'.repeat(1001))).status).toBe(400)
  })
})
