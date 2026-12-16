import { z } from 'zod'
import { mealNoteSchema, setMealNote } from '@/modules/diary/service'
import { withUser, type Params } from '@/server/api'
import { HttpError, body, json, route } from '@/server/http'

/** The note on one meal of a day; an empty text removes it. */
export const PUT = route<Params<{ date: string; meal: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { date, meal } = await params
  if (!z.iso.date().safeParse(date).success) throw new HttpError(400, 'invalid_date', 'Use YYYY-MM-DD')
  if (!/^[a-z0-9_-]{1,32}$/.test(meal)) throw new HttpError(400, 'invalid_meal', 'Unknown meal')
  return json({ note: await setMealNote(db, user.id, date, meal, (await body(req, mealNoteSchema)).text) })
})
