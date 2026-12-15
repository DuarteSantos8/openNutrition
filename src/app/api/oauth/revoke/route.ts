// RFC 7009 revocation: an access or refresh token ends the whole assistant connection.
import { getDb } from '@/db'
import { oauthRoute, preflight, readForm } from '@/modules/mcp/oauth/http'
import { revoke } from '@/modules/mcp/oauth/tokens'

export const POST = oauthRoute(async (req) => {
  await revoke(await getDb(), await readForm(req))
  return new Response(null, { status: 200, headers: { 'cache-control': 'no-store' } })
}, { bucket: 'oauthRevoke' })

export const OPTIONS = preflight
