import { entryDto } from '@/modules/diary/service'
import { splitEntry } from '@/modules/recipes/split'
import { withUser, type Params } from '@/server/api'
import { json, route } from '@/server/http'

/** A logged recipe becomes its ingredients, scaled to the portion that was eaten. */
export const POST = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { id } = await params
  return json({ entries: (await splitEntry(db, user.id, id)).map(entryDto) }, { status: 201 })
})
