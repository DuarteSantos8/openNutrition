import { deleteRecipe, ownRecipeDto, recipeSchema, updateRecipe } from '@/modules/recipes/service'
import { withUser, type Params } from '@/server/api'
import { body, json, route } from '@/server/http'

export const GET = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  return json({ recipe: await ownRecipeDto(db, user.id, (await params).id) })
})

export const PUT = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const { id } = await params
  await updateRecipe(db, user.id, id, await body(req, recipeSchema))
  return json({ recipe: await ownRecipeDto(db, user.id, id) })
})

export const DELETE = route<Params<{ id: string }>>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await deleteRecipe(db, user.id, (await params).id)
  return json({ ok: true })
})
