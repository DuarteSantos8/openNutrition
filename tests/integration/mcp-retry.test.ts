// A write that went through but whose answer could not be put together (the day summary failed)
// must still count as done: the same request_id again answers, it does not save a second time.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { eq } from 'drizzle-orm'
import { freshDb, signUp } from '../helpers'
import { callTool, enableMcp, mcpClient, mcpToken } from '../mcp-helpers'
import { POST as mcpPost } from '@/app/mcp/route'
import { diaryEntries } from '@/db/schema'
import { resetConfig } from '@/server/config'

const fail = { on: false }
vi.mock('@/modules/account/service', async (orig) => {
  const real = await orig<typeof import('@/modules/account/service')>()
  return {
    ...real,
    targetsFor: async (...a: Parameters<typeof real.targetsFor>) => {
      if (fail.on) throw new Error('summary down')
      return real.targetsFor(...a)
    },
  }
})

const env = { ...process.env }
let h: Awaited<ReturnType<typeof freshDb>>

beforeAll(async () => {
  enableMcp()
  h = await freshDb()
})
afterAll(async () => {
  process.env = { ...env }
  resetConfig()
  await h.close()
})

describe('a write whose answer failed', () => {
  it('is saved once and the retry with the same request_id does not save again', async () => {
    const u = await signUp('retry')
    const c = await mcpClient(mcpPost, (await mcpToken(h.db, u.id, ['nutrition:read', 'nutrition:write'])).access_token)
    const args = { date: '2026-12-15', meal: 'lunch', name: 'Poke bowl', energy_kcal: 650, request_id: 'req-poke-1' }
    fail.on = true
    const first = await callTool(c, 'log_quick_entry', args)
    fail.on = false
    expect(first.isError).toBe(false)
    expect(first.data).toMatchObject({ saved: true, day_note: expect.stringMatching(/get_day/) })
    expect(first.data).not.toHaveProperty('day')
    const again = await callTool(c, 'log_quick_entry', args)
    expect(again.isError, again.text).toBe(false)
    expect(again.data).toMatchObject({ saved: true, replayed: true, day_note: first.data.day_note })
    expect(again.data.entries.map((e: { id: string }) => e.id)).toEqual(first.data.entries.map((e: { id: string }) => e.id))
    const rows = (await h.db.select().from(diaryEntries).where(eq(diaryEntries.userId, u.id)))
    expect(rows.map((r) => r.id)).toEqual([first.data.entries[0].id])
    await c.close()
  })
})
