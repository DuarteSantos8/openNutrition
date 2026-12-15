import { describe, expect, it } from 'vitest'
import { logSafe } from '@/modules/mcp/log'
import { redirectAllowed, redirectMatches } from '@/modules/mcp/oauth/redirects'

describe('logs', () => {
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
})

describe('redirect addresses', () => {
  describe('redirectAllowed', () => {
    it('takes https and loopback http only', () => {
      expect(redirectAllowed('https://claude.ai/api/mcp/auth_callback')).toBe(true)
      expect(redirectAllowed('https://chatgpt.com/connector_platform_oauth_redirect')).toBe(true)
      expect(redirectAllowed('http://localhost:33418/callback')).toBe(true)
      expect(redirectAllowed('http://127.0.0.1/callback')).toBe(true)
      expect(redirectAllowed('http://[::1]:8080/cb')).toBe(true)
      expect(redirectAllowed('http://evil.example.com/cb')).toBe(false)
      expect(redirectAllowed('http://localhost.evil.example.com/cb')).toBe(false)
      expect(redirectAllowed('javascript:alert(1)')).toBe(false)
      expect(redirectAllowed('custom-app://cb')).toBe(false)
    })
    it('refuses fragments, logins in the address, relative and overlong ones', () => {
      expect(redirectAllowed('https://a.example.com/cb#x')).toBe(false)
      expect(redirectAllowed('https://user:pw@a.example.com/cb')).toBe(false)
      expect(redirectAllowed('/cb')).toBe(false)
      expect(redirectAllowed('https://a.example.com/' + 'x'.repeat(500))).toBe(false)
    })
  })

  describe('redirectMatches', () => {
    const reg = ['https://claude.ai/api/mcp/auth_callback', 'http://localhost/callback', 'http://127.0.0.1/callback']
    it('matches registered addresses exactly', () => {
      expect(redirectMatches(reg, 'https://claude.ai/api/mcp/auth_callback')).toBe(true)
      expect(redirectMatches(reg, 'https://claude.ai/api/mcp/auth_callback/')).toBe(false)
      expect(redirectMatches(reg, 'https://claude.ai/api/mcp/auth_callback?x=1')).toBe(false)
      expect(redirectMatches(reg, 'https://CLAUDE.ai/api/mcp/auth_callback')).toBe(false)
      expect(redirectMatches(reg, 'https://claude.ai.evil.example.com/api/mcp/auth_callback')).toBe(false)
    })
    it('lets a loopback address use any port (RFC 8252), nothing else changes', () => {
      expect(redirectMatches(reg, 'http://localhost:51234/callback')).toBe(true)
      expect(redirectMatches(reg, 'http://127.0.0.1:9/callback')).toBe(true)
      expect(redirectMatches(reg, 'http://localhost:51234/other')).toBe(false)
      expect(redirectMatches(reg, 'https://localhost:51234/callback')).toBe(false)
      expect(redirectMatches(['http://localhost/callback'], 'http://127.0.0.1:5000/callback')).toBe(false)
    })
    it('a loopback address on another port still may not carry a fragment or credentials', () => {
      const loop = ['http://127.0.0.1/callback']
      expect(redirectMatches(loop, 'http://127.0.0.1:9999/callback#x')).toBe(false)
      expect(redirectMatches(loop, 'http://u:p@127.0.0.1:9999/callback')).toBe(false)
      expect(redirectMatches(loop, 'http://127.0.0.1:9999/callback')).toBe(true)
    })
  })
})
