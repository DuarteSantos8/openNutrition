// AUTO_MIGRATE off and a database behind the code: the server has to say so (Discord, Dec 9).
import { afterEach, describe, expect, it, vi } from 'vitest'
import { countPending, warnIfBehind } from '../../src/db'

const journal = (await import('../../drizzle/meta/_journal.json')).default as { entries: { when: number; tag: string }[] }
const when = (tag: string) => journal.entries.find((e) => e.tag.startsWith(tag))!.when

afterEach(() => vi.restoreAllMocks())

describe('pending migrations', () => {
  it('counts what comes after the last applied one', () => {
    expect(countPending([1, 2, 3], 2)).toBe(1)
    expect(countPending([1, 2, 3], 3)).toBe(0)
    expect(countPending([1, 2, 3], null)).toBe(3)
  })

  it('warns with the fix when a 0.3.1 database meets this version', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    await warnIfBehind({ unsafe: async () => [{ created_at: String(when('0018')) }] })
    const behind = journal.entries.filter((e) => e.when > when('0018')).length
    expect(err).toHaveBeenCalledOnce()
    expect(String(err.mock.calls[0][0])).toContain(`${behind} migrations behind`)
    expect(String(err.mock.calls[0][0])).toContain('db:migrate')
  })

  it('stays quiet when the database is current', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const last = journal.entries[journal.entries.length - 1].when
    await warnIfBehind({ unsafe: async () => [{ created_at: String(last) }] })
    expect(err).not.toHaveBeenCalled()
  })
})
