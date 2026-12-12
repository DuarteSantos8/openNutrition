import { describe, expect, it, vi } from 'vitest'
import { getStackRevision, noteStackMutation, subscribeStackRevision } from '@/lib/client/stackSource'

describe('stack revision', () => {
  it('bumps only for writes that can change the reminders', () => {
    const before = getStackRevision()
    const heard = vi.fn()
    const off = subscribeStackRevision(heard)
    noteStackMutation('GET', '/api/v1/stack')
    noteStackMutation('POST', '/api/v1/intakes')
    noteStackMutation('PATCH', '/api/v1/diary/entries/1')
    expect(getStackRevision()).toBe(before)
    noteStackMutation('PATCH', '/api/v1/stack/abc')
    noteStackMutation('PUT', '/api/v1/supplements/abc')
    expect(getStackRevision()).toBe(before + 2)
    expect(heard).toHaveBeenCalledTimes(2)
    off()
    noteStackMutation('DELETE', '/api/v1/stack/abc')
    expect(heard).toHaveBeenCalledTimes(2)
  })
})
