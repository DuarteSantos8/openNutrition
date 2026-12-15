import { describe, expect, it } from 'vitest'
import { logSafe } from '@/modules/mcp/log'

describe('logSafe', () => {
  it('keeps the kind and first line of an error, never the query parameters', () => {
    const e = new Error('Failed query: insert into "oauth_requests" ("state") values ($1)\nparams: SECRET-STATE-VALUE,https://x/cb')
    expect(logSafe(e)).toBe('Error: Failed query: insert into "oauth_requests" ("state") values ($1)')
    expect(logSafe(e)).not.toContain('SECRET')
  })
  it('handles one-line errors and things that are not errors', () => {
    expect(logSafe(new TypeError('boom'))).toBe('TypeError: boom')
    expect(logSafe('text')).toBe('non-error thrown')
  })
})
