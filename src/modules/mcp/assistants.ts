// The assistants a person has connected (OAuth grants and tokens made for local tools), as
// Settings lists them. Revoking goes through the existing DELETE /me/tokens/:id.
import { and, desc, eq, gt, isNotNull, isNull, or } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '@/db'
import { apiTokens, oauthClients, users } from '@/db/schema'
import { HttpError } from '@/server/http'
import { newToken, sha256 } from '@/server/session'
import { resourceUrl } from './config'
import { MCP_SCOPES } from './scopes'

export async function listAssistants(db: Db, userId: string) {
  const rows = await db
    .select({ t: apiTokens, clientKind: oauthClients.kind })
    .from(apiTokens)
    .leftJoin(oauthClients, eq(oauthClients.id, apiTokens.clientId))
    .where(and(eq(apiTokens.userId, userId), isNotNull(apiTokens.audience), isNull(apiTokens.revokedAt), or(isNull(apiTokens.grantExpiresAt), gt(apiTokens.grantExpiresAt, new Date()))))
    .orderBy(desc(apiTokens.createdAt))
  return rows.map(({ t, clientKind }) => ({
    id: t.id,
    name: t.name,
    kind: t.clientId ? ('oauth' as const) : ('token' as const),
    ...(clientKind ? { clientKind } : {}),
    hint: t.clientId ? null : t.hint,
    scopes: t.scopes,
    createdAt: t.createdAt.toISOString(),
    lastUsedAt: t.lastUsedAt?.toISOString() ?? null,
    expiresAt: t.grantExpiresAt?.toISOString() ?? null,
  }))
}

export const assistantTokenSchema = z.object({
  name: z.string().trim().min(1).max(60),
  scopes: z.array(z.enum(MCP_SCOPES)).max(MCP_SCOPES.length * 2),
  /** lifetime in days, as on the consent screen; 0 = until revoked */
  days: z.union([z.literal(30), z.literal(90), z.literal(365), z.literal(0)]).default(90),
})

/** tokens for local tools one person can have at a time */
export const MAX_LOCAL_TOKENS = 10

/** A bearer token for a local MCP client (Claude Code, Codex): works at /mcp only, shown once. */
export async function createAssistantToken(db: Db, userId: string, input: z.infer<typeof assistantTokenSchema>) {
  const scopes = MCP_SCOPES.filter((s) => s === 'nutrition:read' || input.scopes.includes(s))
  const token = `on_${newToken()}`
  const grantExpiresAt = input.days ? new Date(Date.now() + input.days * 86_400_000) : null
  // the person's row is locked before counting, so two requests for the last slot cannot both see room
  const row = await db.transaction(async (txRaw) => {
    const tx = txRaw as unknown as Db
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('no key update')
    const live = await tx
      .select({ id: apiTokens.id })
      .from(apiTokens)
      .where(and(eq(apiTokens.userId, userId), isNotNull(apiTokens.audience), isNull(apiTokens.clientId), isNull(apiTokens.revokedAt), or(isNull(apiTokens.grantExpiresAt), gt(apiTokens.grantExpiresAt, new Date()))))
    if (live.length >= MAX_LOCAL_TOKENS) throw new HttpError(409, 'too_many_tokens', `At most ${MAX_LOCAL_TOKENS} tokens for local tools; revoke one first`)
    const [r] = await tx.insert(apiTokens).values({ userId, name: input.name, tokenHash: sha256(token), hint: token.slice(-4), scopes, audience: resourceUrl(), grantExpiresAt }).returning()
    return r
  })
  return { token, record: { id: row.id, name: row.name, hint: row.hint, scopes: row.scopes, createdAt: row.createdAt.toISOString() } }
}
