// Settings, Connected apps, AI assistants (docs/MCP.md): session only, 404 while MCP is off.
import { assistantTokenSchema, createAssistantToken, listAssistants } from '@/modules/mcp/assistants'
import { mcpEnabled, resourceUrl } from '@/modules/mcp/config'
import { withUser } from '@/server/api'
import { body, json, notFound, route } from '@/server/http'

export const GET = route(async (req) => {
  if (!mcpEnabled()) throw notFound()
  const { db, user } = await withUser(req)
  return json({ endpoint: resourceUrl(), items: await listAssistants(db, user.id) })
})

/** The token is returned once and never again. */
export const POST = route(async (req) => {
  if (!mcpEnabled()) throw notFound()
  const { db, user } = await withUser(req)
  return json(await createAssistantToken(db, user.id, await body(req, assistantTokenSchema)), { status: 201 })
})
