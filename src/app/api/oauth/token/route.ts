// The token endpoint: authorization_code (with PKCE) and refresh_token grants.
import { getDb } from '@/db'
import { oauthJson } from '@/modules/mcp/oauth/errors'
import { oauthRoute, preflight, readForm } from '@/modules/mcp/oauth/http'
import { tokenRequest } from '@/modules/mcp/oauth/tokens'

export const POST = oauthRoute(async (req) => oauthJson(await tokenRequest(await getDb(), await readForm(req))), { failures: true })

export const OPTIONS = preflight
