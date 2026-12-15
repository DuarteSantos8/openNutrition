// The MCP endpoint's switch and addresses. Everything derives from APP_URL, which must be the
// public https address the assistants reach (see docs/MCP.md for reverse proxies).
import { config } from '@/server/config'

/** On only with MCP_ENABLED and a server that has sign-in (consent needs a signed-in person). */
export function mcpEnabled(): boolean {
  const c = config()
  return c.MCP_ENABLED && c.LOGIN_REQUIRED
}

/** The OAuth issuer: APP_URL without a trailing slash (a path, if any, is kept). */
export function issuer(): string {
  return config().APP_URL.replace(/\/+$/, '')
}

/** The MCP endpoint, which is also the OAuth resource (token audience). */
export function resourceUrl(): string {
  return issuer() + '/mcp'
}

/** Browser origins that may call /mcp: APP_URL's own plus MCP_ALLOWED_ORIGINS. */
export function allowedOrigins(): Set<string> {
  const out = new Set<string>([new URL(config().APP_URL).origin])
  for (const part of (config().MCP_ALLOWED_ORIGINS ?? '').split(',')) {
    const s = part.trim()
    if (!s || s === '*') continue
    try {
      out.add(new URL(s).origin)
    } catch {
      /* not an origin */
    }
  }
  return out
}

/** Said once at start when MCP was asked for but cannot run. */
export function mcpConfigWarning(): string | null {
  const c = config()
  if (c.MCP_ENABLED && !c.LOGIN_REQUIRED) return 'MCP_ENABLED=true is ignored: with LOGIN_REQUIRED=false nobody can sign in to allow an assistant. MCP stays off.'
  return null
}
