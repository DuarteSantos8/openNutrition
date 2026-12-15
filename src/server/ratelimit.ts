// In-memory fixed-window rate limiter. openNutrition is deployed as one process (see
// docs/architecture.md); behind several replicas this would move to Postgres or Redis.

interface Window {
  count: number
  resetAt: number
}
const buckets = new Map<string, Window>()

export interface Limit {
  max: number
  windowMs: number
}

export const LIMITS = {
  login: { max: 10, windowMs: 15 * 60_000 },
  pairRedeem: { max: 10, windowMs: 15 * 60_000 },
  deviceRedeem: { max: 10, windowMs: 15 * 60_000 },
  // REGISTER_LIMIT_PER_HOUR: sign-ups per IP and hour (5); the e2e suite creates more than that
  register: { max: Number(process.env.REGISTER_LIMIT_PER_HOUR) || 5, windowMs: 60 * 60_000 },
  aiAnalyze: { max: 20, windowMs: 60 * 60_000 },
  externalLookup: { max: 60, windowMs: 60_000 },
  externalSearch: { max: 10, windowMs: 60_000 },
  upload: { max: 30, windowMs: 60 * 60_000 },
  export: { max: 10, windowMs: 60 * 60_000 },
  // "Send a test notification": a handful is plenty to see that it works
  pushTest: { max: 5, windowMs: 5 * 60_000 },
  // MCP (docs/MCP.md), per address: client registrations, authorization requests, revocations, and
  // failed token requests (a valid code or refresh token is never held up by someone else's
  // flood); refused bearer tokens on /mcp. Per assistant connection: tool calls and writes.
  // oauthRegister also counts new client metadata documents: one address cannot fill the 500
  // client slots inside the 15 minutes a new client is protected from pruning.
  oauthRegister: { max: 20, windowMs: 60 * 60_000 },
  oauthAuthorize: { max: 60, windowMs: 60_000 },
  oauthRevoke: { max: 30, windowMs: 60_000 },
  oauthTokenFail: { max: 30, windowMs: 60_000 },
  mcpBadToken: { max: 30, windowMs: 60_000 },
  mcpCalls: { max: 120, windowMs: 60_000 },
  mcpWrites: { max: 60, windowMs: 60 * 60_000 },
} satisfies Record<string, Limit>

/** Seconds until retry when the limit is already used up, else 0; counts nothing. */
export function peek(name: string, key: string, limit: Limit, now = Date.now()): number {
  const w = buckets.get(`${name}:${key}`)
  return w && w.resetAt > now && w.count >= limit.max ? Math.ceil((w.resetAt - now) / 1000) : 0
}

/** Returns seconds until retry when the limit is exceeded, else 0. */
export function hit(name: string, key: string, limit: Limit, now = Date.now()): number {
  const id = `${name}:${key}`
  let w = buckets.get(id)
  if (!w || w.resetAt <= now) {
    w = { count: 0, resetAt: now + limit.windowMs }
    buckets.set(id, w)
  }
  w.count++
  if (buckets.size > 50_000) for (const [k, v] of buckets) if (v.resetAt <= now) buckets.delete(k)
  return w.count > limit.max ? Math.ceil((w.resetAt - now) / 1000) : 0
}

export function resetRateLimits() {
  buckets.clear()
}
