import { z } from 'zod'
import { duplicateEntry, entryDto } from '@/modules/diary/service'
import { once } from '@/server/idempotency'
import { madeAt, queuedMeal } from '@/server/queued'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { id } = await params
  const target = await body(req, z.object({ date: z.iso.date().optional(), mealSlot: z.string().max(32).optional() }))
  return once(req, db, user.id, async (db) => {
    return json({ entry: entryDto(await duplicateEntry(db, user, id, { ...target, mealSlot: queuedMeal(req, user, target.mealSlot) }, madeAt(req))) }, { status: 201 })
  })
})
