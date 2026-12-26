import { copyEntries, copySchema, entryDto } from '@/modules/diary/service'
import { once } from '@/server/idempotency'
import { madeAt, queuedMeal } from '@/server/queued'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

/** Copy a previous meal, or repeat a whole day when no meal is given. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, copySchema)
  return once(req, db, user.id, async (db) => {
    const entries = await copyEntries(db, user, { ...input, toMeal: queuedMeal(req, user, input.toMeal) }, madeAt(req))
    return json({ entries: entries.map(entryDto) }, { status: 201 })
  })
})
