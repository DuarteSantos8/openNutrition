import { describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { proxy } from '@/proxy'

const req = (path: string, cookie = '') => new NextRequest(new URL(path, 'http://localhost'), { headers: cookie ? { cookie } : {} })
const target = (r: Response) => r.headers.get('location')

describe('proxy', () => {
  it('sends signed-out visitors to sign in', () => {
    expect(target(proxy(req('/stats')))).toBe('http://localhost/login?next=%2Fstats')
    expect(target(proxy(req('/login')))).toBeNull()
  })
  it('sends a new account to the setup survey before any screen renders (B8)', () => {
    expect(target(proxy(req('/', 'on_session=x; on_setup=1')))).toBe('http://localhost/welcome')
    expect(target(proxy(req('/welcome', 'on_session=x; on_setup=1')))).toBeNull()
    expect(target(proxy(req('/', 'on_session=x; on_setup=')))).toBeNull()
    expect(target(proxy(req('/', 'on_session=x')))).toBeNull()
  })
  it('leaves the MCP endpoint and discovery documents to their handlers (their 401 and JSON must reach the client)', () => {
    expect(target(proxy(req('/mcp')))).toBeNull()
    expect(target(proxy(req('/.well-known/oauth-protected-resource/mcp')))).toBeNull()
    expect(target(proxy(req('/.well-known/oauth-authorization-server')))).toBeNull()
  })
  it('protects pages that only start like those addresses', () => {
    expect(target(proxy(req('/mcp-help')))).toBe('http://localhost/login?next=%2Fmcp-help')
    expect(target(proxy(req('/mcpx')))).toBe('http://localhost/login?next=%2Fmcpx')
  })
  it('lets a brand-new account answer an assistant\'s consent screen before the setup survey', () => {
    expect(target(proxy(req('/connect/00000000-0000-0000-0000-000000000000', 'on_session=x; on_setup=1')))).toBeNull()
    expect(target(proxy(req('/connect', 'on_session=x; on_setup=1')))).toBe('http://localhost/welcome')
  })
})
