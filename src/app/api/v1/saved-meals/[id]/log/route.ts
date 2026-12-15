import { z } from 'zod'
import { entryDto, logSavedMeal } from '@/modules/diary/service'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'
import { once } from '@/server/idempotency'

export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  return once(req, db, user.id, async () => {
    const input = await body(req, z.object({ date: z.iso.date(), mealSlot: z.string().max(32), portion: z.number().positive().max(20).optional() }))
    const entries = await logSavedMeal(db, user, (await params).id, input.date, input.mealSlot, { portion: input.portion })
    return json({ entries: entries.map(entryDto) }, { status: 201 })
  })
})
