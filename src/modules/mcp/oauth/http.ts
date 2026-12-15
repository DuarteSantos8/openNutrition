// Plumbing shared by the OAuth routes: off means 404, protocol errors as RFC 6749 JSON, CORS for
// clients that sign in from a browser (these routes never read a cookie), form or JSON bodies.
import { clientIp, HttpError, limit } from '@/server/http'
import { hit, LIMITS, peek } from '@/server/ratelimit'
import { logSafe } from '../log'
import { mcpEnabled } from '../config'
import { OAuthError, oauthErrorResponse, oauthJson } from './errors'

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'Authorization, Content-Type, MCP-Protocol-Version',
  'access-control-max-age': '600',
}

function withCors(res: Response): Response {
  const headers = new Headers(res.headers)
  for (const [k, v] of Object.entries(CORS)) headers.set(k, v)
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers })
}

export const notThere = () => oauthJson({ error: 'not_found', error_description: 'MCP is not enabled on this server' }, 404)

type Bucket = 'oauthRegister' | 'oauthAuthorize' | 'oauthRevoke'

/** OAuth requests are small; anything bigger is refused before it is read */
export const MAX_BODY = 16_384

/**
 * An OAuth route: 404 while MCP is off, errors as JSON, CORS on every answer. Anonymous routes have
 * their own per-address bucket; the token endpoint counts only failed requests (failures), so a
 * valid code or refresh token is never refused because someone else flooded registrations.
 */
export function oauthRoute(fn: (req: Request) => Promise<Response>, opts: { bucket?: Bucket; failures?: boolean } = {}) {
  return async (req: Request): Promise<Response> => {
    if (!mcpEnabled()) return notThere()
    const ip = clientIp(req)
    if (Number(req.headers.get('content-length') ?? 0) > MAX_BODY) return withCors(oauthJson({ error: 'invalid_request', error_description: 'The request is too large' }, 413))
    try {
      if (opts.bucket) limit(opts.bucket, ip, LIMITS[opts.bucket])
      if (opts.failures && peek('oauthTokenFail', ip, LIMITS.oauthTokenFail) > 0) throw new HttpError(429, 'rate_limited')
      return withCors(await fn(req))
    } catch (e) {
      if (e instanceof OAuthError) {
        if (opts.failures) hit('oauthTokenFail', ip, LIMITS.oauthTokenFail)
        return withCors(oauthErrorResponse(e))
      }
      if (e instanceof HttpError && e.status === 429) return withCors(oauthJson({ error: 'rate_limited', error_description: 'Too many requests, try again later' }, 429))
      console.error('oauth:', logSafe(e))
      return withCors(oauthJson({ error: 'server_error', error_description: 'Something went wrong' }, 500))
    }
  }
}

export const preflight = async () => (mcpEnabled() ? withCors(new Response(null, { status: 204 })) : notThere())

/**
 * The request body as text, counted in bytes while it arrives: a body without a Content-Length (a
 * chunked request) is cancelled as soon as it passes MAX_BODY instead of being held in memory.
 */
export async function readBody(req: Request): Promise<string> {
  if (!req.body) return ''
  const reader = req.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) {
      await reader.cancel()
      throw new Error('too large')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const c of chunks) {
    bytes.set(c, at)
    at += c.byteLength
  }
  return new TextDecoder().decode(bytes)
}

/** A token or revocation request: form-urlencoded (the standard) or JSON; client_id may come in Basic. */
export async function readForm(req: Request): Promise<Record<string, string | undefined>> {
  const type = req.headers.get('content-type') ?? ''
  const out: Record<string, string | undefined> = {}
  let raw: unknown
  try {
    const text = await readBody(req)
    raw = type.includes('application/json') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text))
  } catch {
    throw new OAuthError('invalid_request', 'The body must be form-urlencoded or JSON')
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) for (const [k, v] of Object.entries(raw)) if (typeof v === 'string' && v.length <= 4096) out[k] = v
  const authz = req.headers.get('authorization')
  if (authz?.startsWith('Basic ') && !out.client_id) {
    try {
      const user = Buffer.from(authz.slice(6), 'base64').toString('utf8').split(':')[0]
      if (user) out.client_id = decodeURIComponent(user)
    } catch {
      /* ignored: client_id then has to be in the body */
    }
  }
  return out
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** The page a person sees when an app sent them here wrongly: nothing is sent back to that app. */
export function errorPage(message: string, status = 400): Response {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>openNutrition</title></head><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:3rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.25rem">This sign-in cannot continue</h1><p>${escape(message)}</p><p>Go back to the app and try connecting again.</p></body></html>`
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}
