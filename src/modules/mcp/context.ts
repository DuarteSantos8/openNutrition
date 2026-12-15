// What a tool knows about its caller: the database, the person (read fresh on every request), the
// assistant connection and what it was granted, and the person's today.
import type { Db } from '@/db'
import { userToday } from '@/lib/userToday'
import type { User } from '@/server/session'
import type { McpScope } from './scopes'

export interface ToolCtx {
  db: Db
  user: User
  /** the api_tokens row of this assistant connection */
  tokenId: string
  scopes: McpScope[]
  now: Date
}

export function todayOf(ctx: ToolCtx) {
  return userToday(ctx.user.settings, ctx.now)
}
