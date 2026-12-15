// Housekeeping for the sign-in state: nothing is kept longer than it is useful.
//  - sign-in requests: a day after they were answered or expired (they hold a state and an address);
//  - used refresh tokens: 30 days (enough to recognise a replay of a recent one);
//  - every refresh token of a connection that was revoked or has run out.
// Runs now and then from the OAuth endpoints; cheap, indexed deletes.
import { and, isNotNull, lt, or, sql } from 'drizzle-orm'
import type { Db } from '@/db'
import { apiTokens, oauthRefreshTokens, oauthRequests } from '@/db/schema'

const DAY = 86_400_000

export async function pruneOAuthState(db: Db, now = new Date()) {
  const dayAgo = new Date(now.getTime() - DAY)
  await db.delete(oauthRequests).where(or(lt(oauthRequests.expiresAt, dayAgo), and(isNotNull(oauthRequests.usedAt), lt(oauthRequests.usedAt, dayAgo))))
  await db.delete(oauthRefreshTokens).where(and(isNotNull(oauthRefreshTokens.usedAt), lt(oauthRefreshTokens.usedAt, new Date(now.getTime() - 30 * DAY))))
  await db
    .delete(oauthRefreshTokens)
    .where(sql`${oauthRefreshTokens.tokenId} in (select ${apiTokens.id} from ${apiTokens} where ${apiTokens.revokedAt} is not null or ${apiTokens.grantExpiresAt} < ${now.toISOString()}::timestamptz)`)
}
