// Deleting (its own permission, confirm required, all or nothing, the deleted entries come back
// for an undo), changing targets (its own permission, partial changes), and what is left of the
// day's targets.
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { eq } from 'drizzle-orm'
import type { Client } from '@modelcontextprotocol/client'
import { call, freshDb, signUp } from '../helpers'
import { callTool, enableMcp, mcpClient, mcpToken } from '../mcp-helpers'
import { POST as mcpPost } from '@/app/mcp/route'
import { GET as day } from '@/app/api/v1/diary/[date]/route'
import { POST as add } from '@/app/api/v1/diary/entries/route'
import { PUT as putTargets } from '@/app/api/v1/me/targets/route'
import { diaryEntries } from '@/db/schema'
import { resetConfig } from '@/server/config'
import { resetRateLimits } from '@/server/ratelimit'

const env = { ...process.env }
let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let writer: Client, deleter: Client, planner: Client
const D = '2026-12-15'

const quick = (cookie: string, name: string, nutrients: Record<string, number>, date = D, mealSlot = 'lunch') =>
  call(add, 'POST', '/x', { cookie, body: { date, mealSlot, amount: 1, unit: 'serving', sourceKind: 'custom', custom: { name, nutrients } } }).then((r) => r.json.entry.id as string)

beforeAll(async () => {
  enableMcp()
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  await call(putTargets, 'PUT', '/x', { cookie: alice.cookie, body: { effectiveFrom: '2026-12-01', targets: { energy: 2400, protein: 160, carbohydrate: 250, fat: 80 } } })
  writer = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read', 'nutrition:write'])).access_token)
  deleter = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read', 'nutrition:write', 'nutrition:delete'])).access_token)
  planner = await mcpClient(mcpPost, (await mcpToken(h.db, alice.id, ['nutrition:read', 'targets:write'])).access_token)
  resetRateLimits()
})
afterAll(async () => {
  await Promise.all([writer, deleter, planner].map((c) => c?.close()))
  process.env = { ...env }
  resetConfig()
  await h.close()
})

describe('deleting', () => {
  it('a connection allowed to log but not to delete has no delete tools, and cannot delete', async () => {
    const id = await quick(alice.cookie, 'Kept', { energy: 100 })
    const names = (await writer.listTools()).tools.map((t) => t.name)
    expect(names).not.toContain('delete_diary_entries')
    expect(names).not.toContain('delete_saved_meal')
    const r = await writer.callTool({ name: 'delete_diary_entries', arguments: { ids: [id], confirm: true } }).catch((e: Error) => ({ isError: true, e }))
    expect(r.isError).toBe(true)
    expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, id))).toHaveLength(1)
  })

  it('is marked destructive and needs confirm: true', async () => {
    const t = (await deleter.listTools()).tools.find((x) => x.name === 'delete_diary_entries')!
    expect(t.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: true })
    const id = await quick(alice.cookie, 'Still here', { energy: 100 })
    expect((await callTool(deleter, 'delete_diary_entries', { ids: [id] })).isError).toBe(true)
    expect((await callTool(deleter, 'delete_diary_entries', { ids: [id], confirm: false })).isError).toBe(true)
    expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, id))).toHaveLength(1)
  })

  it('removes the duplicate, answers with what was deleted and the new day totals; the app agrees', async () => {
    const a = await quick(alice.cookie, 'Croissant', { energy: 230, protein: 5 }, '2026-12-14', 'breakfast')
    const b = await quick(alice.cookie, 'Croissant', { energy: 230, protein: 5 }, '2026-12-14', 'breakfast')
    const r = await callTool(deleter, 'delete_diary_entries', { ids: [b], confirm: true })
    expect(r.data.deleted).toEqual([expect.objectContaining({ id: b, name: 'Croissant', meal: 'breakfast', date: '2026-12-14', amount: 1, unit: 'serving', nutrients: { energy_kcal: 230, protein_g: 5 } })])
    expect(r.data.days[0]).toMatchObject({ date: '2026-12-14', totals: { energy_kcal: 230 } })
    const app = await call(day, 'GET', '/x', { cookie: alice.cookie, params: { date: '2026-12-14' } })
    expect(app.json.meals.flatMap((m: { entries: { id: string }[] }) => m.entries.map((e) => e.id))).toEqual([a])
  })

  it('all or nothing: one id that is not this person\'s stops the whole delete', async () => {
    const mine = await quick(alice.cookie, 'Mine', { energy: 100 })
    const theirs = await quick(bob.cookie, 'Theirs', { energy: 100 })
    const r = await callTool(deleter, 'delete_diary_entries', { ids: [mine, theirs], confirm: true })
    expect(r.text).toMatch(/^not_found/)
    expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, mine))).toHaveLength(1)
    expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, theirs))).toHaveLength(1)
  })

  it('delete_saved_meal removes a saved meal, not the entries it was made from', async () => {
    const e = await quick(alice.cookie, 'Oats', { energy: 300 }, '2026-12-13', 'breakfast')
    const s = await callTool(deleter, 'save_meal', { name: 'Oats', entry_ids: [e] })
    const r = await callTool(deleter, 'delete_saved_meal', { id: s.data.meal.id, confirm: true })
    expect(r.data).toMatchObject({ deleted: { id: s.data.meal.id, name: 'Oats' } })
    expect((await callTool(deleter, 'list_saved_meals', {})).data.items).toHaveLength(0)
    expect(await h.db.select().from(diaryEntries).where(eq(diaryEntries.id, e))).toHaveLength(1)
  })
})

describe('targets', () => {
  it('needs its own permission', async () => {
    expect((await deleter.listTools()).tools.map((t) => t.name)).not.toContain('update_targets')
  })

  it('changes only what is named; null removes a target; from today on unless a day is given', async () => {
    const r = await callTool(planner, 'update_targets', { protein_g: 180, fat_g: null, effective_from: '2026-12-10', confirm: true })
    expect(r.isError).toBe(false)
    expect(r.data.before).toMatchObject({ energy_kcal: 2400, protein_g: 160, fat_g: 80 })
    expect(r.data.targets).toEqual({ energy_kcal: 2400, protein_g: 180, carbohydrate_g: 250 })
    const t = await callTool(planner, 'get_targets', { date: '2026-12-12' })
    expect(t.data.base).toEqual({ energy_kcal: 2400, protein_g: 180, carbohydrate_g: 250 })
    const earlier = await callTool(planner, 'get_targets', { date: '2026-12-05' })
    expect(earlier.data.base.protein_g).toBe(160)
  })

  it('a change dated back keeps later changes to other targets', async () => {
    await callTool(planner, 'update_targets', { energy_kcal: 1800, effective_from: '2026-12-12', confirm: true })
    const r = await callTool(planner, 'update_targets', { protein_g: 170, effective_from: '2026-12-11', confirm: true })
    expect(r.isError).toBe(false)
    expect((await callTool(planner, 'get_targets', { date: '2026-12-11' })).data.base).toMatchObject({ energy_kcal: 2400, protein_g: 170 })
    expect((await callTool(planner, 'get_targets', { date: '2026-12-13' })).data.base).toMatchObject({ energy_kcal: 1800, protein_g: 170 })
    // put things back for the tests below
    await callTool(planner, 'update_targets', { energy_kcal: 2400, effective_from: '2026-12-12', confirm: true })
    await callTool(planner, 'update_targets', { protein_g: 180, effective_from: '2026-12-11', confirm: true })
  })

  it('a change dated back needs confirm: true and says which versions it changed; it is marked destructive', async () => {
    const t = (await planner.listTools()).tools.find((x) => x.name === 'update_targets')!
    expect(t.annotations?.destructiveHint).toBe(true)
    const no = await callTool(planner, 'update_targets', { fibre_g: 30, effective_from: '2026-12-02' })
    expect(no.isError).toBe(true)
    expect(no.text).toMatch(/^confirm_required/)
    const yes = await callTool(planner, 'update_targets', { fibre_g: 30, effective_from: '2026-12-02', confirm: true })
    expect(yes.data.changed_versions).toEqual(expect.arrayContaining(['2026-12-02', '2026-12-10']))
  })

  it('refuses an empty change and impossible values', async () => {
    expect((await callTool(planner, 'update_targets', {})).isError).toBe(true)
    expect((await callTool(planner, 'update_targets', { energy_kcal: 50000 })).isError).toBe(true)
  })
})

describe('remaining', () => {
  it('get_day says what is left of each target; a value some entries lack is an upper bound', async () => {
    const date = '2026-12-20'
    await quick(alice.cookie, 'Bento', { energy: 600, protein: 45 }, date)
    await quick(alice.cookie, 'Rice', { energy: 300, protein: 6, carbohydrate: 66 }, date, 'dinner')
    const r = await callTool(deleter, 'get_day', { date })
    expect(r.data.remaining.energy_kcal).toEqual({ target: 2400, consumed: 900, remaining: 1500, percent: 38, partial: false })
    expect(r.data.remaining.protein_g).toMatchObject({ target: 180, consumed: 51, remaining: 129 })
    expect(r.data.remaining.carbohydrate_g).toMatchObject({ consumed: 66, partial: true })
  })

  it('a log answer carries the new remaining too', async () => {
    const r = await callTool(deleter, 'log_quick_entry', { date: '2026-12-21', meal: 'lunch', name: 'Salad', energy_kcal: 400, protein_g: 30 })
    expect(r.data.day.remaining.protein_g).toMatchObject({ consumed: 30, remaining: 150 })
  })
})
