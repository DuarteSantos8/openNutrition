import { deleteSavedMeal, updateSavedMeal, updateSavedMealSchema } from '@/modules/diary/service'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const PATCH = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  return json({ meal: await updateSavedMeal(db, user.id, (await params).id, await body(req, updateSavedMealSchema)) })
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await deleteSavedMeal(db, user.id, (await params).id)
  return json({ ok: true })
})
