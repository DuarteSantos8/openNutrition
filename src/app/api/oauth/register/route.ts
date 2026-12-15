// RFC 7591 client registration for MCP clients (docs/MCP.md). Public clients only.
import { getDb } from '@/db'
import { registerClient } from '@/modules/mcp/oauth/clients'
import { OAuthError, oauthJson } from '@/modules/mcp/oauth/errors'
import { oauthRoute, preflight, readBody } from '@/modules/mcp/oauth/http'

export const POST = oauthRoute(async (req) => {
  let body: unknown
  try {
    body = JSON.parse(await readBody(req))
  } catch {
    throw new OAuthError('invalid_client_metadata', 'The registration must be JSON')
  }
  const r = await registerClient(await getDb(), body)
  return oauthJson(r.body, r.status)
}, { bucket: 'oauthRegister' })

export const OPTIONS = preflight
