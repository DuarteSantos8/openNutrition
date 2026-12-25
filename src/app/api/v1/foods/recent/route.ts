import { recentFoods } from '@/modules/diary/service'
import { recentRecipes } from '@/modules/recipes/service'
import { withUser } from '@/server/api'
import { json, route } from '@/server/http'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  // recipes on their own: an app that does not know them yet reads the foods only
  return json({ items: await recentFoods(db, user.id), recipes: await recentRecipes(db, user.id) })
})
