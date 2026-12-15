// RFC 7591 client registration for MCP clients (docs/MCP.md). Public clients only.
import { getDb } from '@/db'
import { registerClient } from '@/modules/mcp/oauth/clients'
import { OAuthError, oauthJson } from '@/modules/mcp/oauth/errors'
import { MAX_BODY, oauthRoute, preflight } from '@/modules/mcp/oauth/http'

export const POST = oauthRoute(async (req) => {
  let body: unknown
  try {
    const text = await req.text()
    if (text.length > MAX_BODY) throw new Error('too large')
    body = JSON.parse(text)
  } catch {
    throw new OAuthError('invalid_client_metadata', 'The registration must be JSON')
  }
  const r = await registerClient(await getDb(), body)
  return oauthJson(r.body, r.status)
}, { bucket: 'oauthRegister' })

export const OPTIONS = preflight
