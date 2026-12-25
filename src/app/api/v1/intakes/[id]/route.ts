import { deleteIntake, intakePatchSchema, updateIntake } from '@/modules/supplements/service'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const PATCH = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { userId: _u, ...intake } = await updateIntake(db, user, (await params).id, await body(req, intakePatchSchema))
  return json({ intake })
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await deleteIntake(db, user, (await params).id)
  return json({ ok: true })
})
