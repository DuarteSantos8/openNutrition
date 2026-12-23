import { entryDto } from '@/modules/diary/service'
import { unsplitEntry, unsplitSchema } from '@/modules/recipes/split'
import { withUser } from '@/server/api'
import { body, json, route } from '@/server/http'

/** Takes a split back: the recipe returns where it was and its ingredients go, in one step. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ entry: entryDto(await unsplitEntry(db, user, await body(req, unsplitSchema))) }, { status: 201 })
})
