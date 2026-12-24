import { z } from 'zod'
import { entryDto, logSavedMeal } from '@/modules/diary/service'
import { once } from '@/server/idempotency'
import { madeAt, queuedMeal } from '@/server/queued'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  return once(req, db, user.id, async () => {
    const input = await body(req, z.object({ date: z.iso.date(), mealSlot: z.string().max(32) }))
    const entries = await logSavedMeal(db, user, (await params).id, input.date, queuedMeal(req, user, input.mealSlot), madeAt(req))
    return json({ entries: entries.map(entryDto) }, { status: 201 })
  })
})
