import { contributeFood, contributionSchema, foodDto, rememberSearch, searchFoods, searchSchema } from '@/modules/foods/service'
import { withUser } from '@/server/api'
import { body, json, query, route } from '@/server/http'

/** Catalogue search. A session, or a token with foods:read (plus foods:private:read for own foods). */
export const GET = route(async (req) => {
  const { db, user, auth } = await withUser(req, 'foods:read')
  const input = query(req, searchSchema)
  const privateFoods = auth.via === 'session' || (auth.scopes?.includes('foods:private:read') ?? false)
  // even a private-foods token is ranked without diary history: eating habits stay private
  const r = await searchFoods(db, user.id, input, user.locale, { publicOnly: !privateFoods, diaryRanking: auth.via === 'session' })
  if (auth.via === 'session' && input.q && input.page === 1 && new URL(req.url).searchParams.get('remember') === '1') await rememberSearch(db, user.id, input.q)
  return json({ items: r.items.map(foodDto), hasMore: r.hasMore, page: input.page })
})

/** Contribute a missing product. Visible to its author right away, to everyone after review. */
export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  const food = await contributeFood(db, user, await body(req, contributionSchema))
  return json({ food: foodDto(food) }, { status: 201 })
})
