import { addEntry, addEntrySchema, entryDto } from '@/modules/diary/service'
import { once } from '@/server/idempotency'
import { madeAt, queuedMeal } from '@/server/queued'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, addEntrySchema)
  return once(req, db, user.id, async (db) => {
    // one that comes back (`was`) may return to a meal that is no longer in the settings
    const entry = await addEntry(db, user, input.was ? input : { ...input, mealSlot: queuedMeal(req, user, input.mealSlot) }, madeAt(req))
    return json({ entry: entryDto(entry) }, { status: 201 })
  })
})
