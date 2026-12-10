import { dayTypeSchema, setDayType } from '@/modules/account/dayTargets'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

// Mark one day as a training day or a rest day, over what the schedule says (training: null = back to it)
export const PUT = route(async (req) => {
  const { db, user } = await withUser(req)
  return json(await setDayType(db, user, await body(req, dayTypeSchema)))
})
