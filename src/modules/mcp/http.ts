// The /mcp endpoint: Streamable HTTP, stateless (both protocol eras), behind an
// OAuth bearer token issued for this endpoint only. Unauthenticated requests get the 401 challenge
// that starts the assistant's sign-in (docs/MCP.md).
import { createMcpHandler } from '@modelcontextprotocol/server'
import { getDb } from '@/db'
import { clientIp } from '@/server/http'
import { hit, LIMITS } from '@/server/ratelimit'
import { allowedOrigins, issuer, mcpEnabled } from './config'
import type { ToolCtx } from './context'
import { logSafe } from './log'
import { verifyAccessToken } from './oauth/tokens'
import { buildServer } from './server'

const handler = createMcpHandler((c) => buildServer(c.authInfo?.extra?.ctx as ToolCtx), {
  // 'auto' answers with one JSON body (no tool sends progress notifications)
  maxRequestBodySize: 1_000_000,
  onerror: (e) => console.error('mcp:', logSafe(e)),
  logger: { warn: (...a: unknown[]) => console.warn('mcp:', ...a) },
})

const jsonError = (status: number, body: Record<string, unknown>, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers } })

function challenge(withToken: boolean, description?: string): string {
  const parts = [`realm="openNutrition"`, `resource_metadata="${issuer()}/.well-known/oauth-protected-resource/mcp"`, `scope="nutrition:read"`]
  if (withToken) parts.push(`error="invalid_token"`, `error_description="${description ?? 'The token is unknown, expired or revoked'}"`)
  return 'Bearer ' + parts.join(', ')
}

/** CORS for the browser origins allowed in MCP_ALLOWED_ORIGINS (e.g. the MCP Inspector); never "*". */
function withCors(res: Response, origin: string | null): Response {
  if (!origin) return res
  const headers = new Headers(res.headers)
  headers.set('access-control-allow-origin', origin)
  headers.set('access-control-expose-headers', 'WWW-Authenticate, Mcp-Session-Id, MCP-Protocol-Version')
  headers.append('vary', 'Origin')
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

export async function handleMcp(req: Request): Promise<Response> {
  if (!mcpEnabled()) return jsonError(404, { error: 'not_found', error_description: 'MCP is not enabled on this server' })
  const origin = req.headers.get('origin')
  if (origin && !allowedOrigins().has(origin)) return jsonError(403, { error: 'forbidden_origin', error_description: 'This origin may not call the MCP endpoint' })
  if (req.method === 'OPTIONS')
    return withCors(
      new Response(null, {
        status: 204,
        headers: {
          'access-control-allow-methods': 'POST, GET, DELETE, OPTIONS',
          'access-control-allow-headers': 'Authorization, Content-Type, Accept, MCP-Protocol-Version, Mcp-Method, Mcp-Name, Mcp-Session-Id, Last-Event-ID',
          'access-control-max-age': '600',
        },
      }),
      origin,
    )
  return withCors(await serve(req), origin)
}

async function serve(req: Request): Promise<Response> {

  const authz = req.headers.get('authorization')
  const token = authz?.startsWith('Bearer ') ? authz.slice(7).trim() : ''
  const db = await getDb()
  const caller = token ? await verifyAccessToken(db, token) : null
  if (!caller) {
    // no token at all is how every sign-in starts: always the challenge; only refused tokens count
    if (token) {
      const retry = hit('mcpBadToken', clientIp(req), LIMITS.mcpBadToken)
      if (retry > 0) return jsonError(429, { error: 'rate_limited' }, { 'retry-after': String(retry) })
    }
    return jsonError(401, { error: token ? 'invalid_token' : 'unauthorized' }, { 'www-authenticate': challenge(!!token) })
  }
  const retry = hit('mcpCalls', caller.tokenId, LIMITS.mcpCalls)
  if (retry > 0) return jsonError(429, { error: 'rate_limited' }, { 'retry-after': String(retry) })

  // an assistant never acts as an admin, whoever it works for: no service takes an admin path from here
  const ctx: ToolCtx = { db, user: { ...caller.user, role: 'user' }, tokenId: caller.tokenId, scopes: caller.scopes, now: new Date() }
  return handler.fetch(req, { authInfo: { token: '[redacted]', clientId: caller.tokenId, scopes: caller.scopes, extra: { ctx } } })
}
