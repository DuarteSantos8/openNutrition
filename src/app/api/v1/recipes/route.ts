import { createRecipe, listRecipes, ownRecipeDto, recipeSchema } from '@/modules/recipes/service'
import { recipeReplacingEntries, replaceSchema } from '@/modules/recipes/fromMeal'
import { withUser } from '@/server/api'
import { body, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

export const GET = route(async (req) => {
  const { db, user } = await withUser(req)
  return json({ items: await listRecipes(db, user.id) })
})

export const POST = route(async (req) => {
  const { db, user } = await withUser(req)
  const input = await body(req, recipeSchema.extend({ replace: replaceSchema.optional() }))
  if (input.photoFrom) limit('recipe-photo', user.id, LIMITS.recipePhoto)
  // made from a meal: the recipe can take the place of the foods it was made of (#53)
  const r = input.replace ? (await recipeReplacingEntries(db, user, input, input.replace)).recipe : await createRecipe(db, user.id, input)
  return json({ recipe: await ownRecipeDto(db, user.id, r.id) }, { status: 201 })
})
