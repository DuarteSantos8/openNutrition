import { z } from 'zod'
import { skipPlanned } from '@/modules/account/service'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'
import { publicUser } from '@/server/session'

/** Leave one line of the meal plan out on a date, or take that back. Only that date is written: the page may be hours old. */
export const PUT = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { date, skip } = await body(req, z.object({ date: z.iso.date(), skip: z.boolean() }))
  return json({ user: publicUser(await skipPlanned(db, user.id, (await params).id, date, skip)) })
})
