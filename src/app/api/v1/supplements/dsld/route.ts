import { z } from 'zod'
import { dsldSearch } from '@/modules/sources/dsld'
import { isSourceEnabled, loadSourceSettings } from '@/modules/sources/settings'
import { ProviderError } from '@/modules/sources/types'
import { withUser } from '@/server/api'
import { HttpError, json, limit, query, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

/** Search the NIH label database (explicit action, rate limited). */
export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  const { q } = query(req, z.object({ q: z.string().trim().min(2).max(120) }))
  if (!isSourceEnabled(await loadSourceSettings(db), 'dsld')) throw new HttpError(400, 'provider_unavailable', 'The NIH label database is switched off')
  limit('dsld-search', user.id, LIMITS.externalSearch)
  try {
    return json({ items: await dsldSearch(q, 15) })
  } catch (e) {
    if (e instanceof ProviderError) throw new HttpError(e.kind === 'rate_limited' ? 429 : 502, `provider_${e.kind}`, e.message)
    throw e
  }
})
