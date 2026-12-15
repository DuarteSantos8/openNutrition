// "Allow" on the consent screen: grants what the person ticked, answers with where to go next.
import { z } from 'zod'
import { mcpEnabled } from '@/modules/mcp/config'
import { approve, GRANT_DAYS } from '@/modules/mcp/oauth/authorize'
import { MCP_SCOPES } from '@/modules/mcp/scopes'
import { withUser, type Params } from '@/server/api'
import { body, json, notFound, route } from '@/server/http'

const schema = z.object({
  scopes: z.array(z.enum(MCP_SCOPES)).max(10),
  days: z.union(GRANT_DAYS.map((d) => z.literal(d)) as unknown as [z.ZodLiteral<0>, z.ZodLiteral<30>, z.ZodLiteral<90>, z.ZodLiteral<365>]),
  timezone: z.string().max(60).optional(),
})

export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  if (!mcpEnabled()) throw notFound()
  const { db, user } = await withUser(req)
  return json(await approve(db, user, (await params).id, await body(req, schema)))
})
