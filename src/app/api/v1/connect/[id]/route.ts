// The consent screen's view of a pending assistant sign-in (session only; tokens are refused).
import { mcpEnabled } from '@/modules/mcp/config'
import { consentView } from '@/modules/mcp/oauth/authorize'
import { withUser, type Params } from '@/server/api'
import { json, notFound, route } from '@/server/http'

export const GET = route<Params<{ id: string }>>(async (req, { params }) => {
  if (!mcpEnabled()) throw notFound()
  const { db, user } = await withUser(req)
  return json(await consentView(db, user.id, (await params).id))
})
