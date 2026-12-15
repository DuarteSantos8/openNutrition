// "Deny" on the consent screen: the app is told no (access_denied).
import { mcpEnabled } from '@/modules/mcp/config'
import { deny } from '@/modules/mcp/oauth/authorize'
import { withUser, type Params } from '@/server/api'
import { json, notFound, route } from '@/server/http'

export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  if (!mcpEnabled()) throw notFound()
  const { db, user } = await withUser(req)
  return json(await deny(db, user, (await params).id))
})
