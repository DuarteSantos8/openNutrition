// The authorization endpoint: checks the request and sends the browser to the consent screen.
import { getDb } from '@/db'
import { issuer } from '@/modules/mcp/config'
import { startAuthorize } from '@/modules/mcp/oauth/authorize'
import { errorPage, oauthRoute } from '@/modules/mcp/oauth/http'
import { clientIp } from '@/server/http'

export const GET = oauthRoute(async (req) => {
  const r = await startAuthorize(await getDb(), new URL(req.url).searchParams, clientIp(req))
  if (r.kind === 'page') return errorPage(r.message, r.status)
  const location = r.kind === 'consent' ? `${issuer()}/connect/${r.id}` : r.url
  return new Response(null, { status: 302, headers: { location, 'cache-control': 'no-store' } })
}, { bucket: 'oauthAuthorize' })
