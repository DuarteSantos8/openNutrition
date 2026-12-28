import { readRecipePhoto, removeRecipePhoto, setRecipePhoto } from '@/modules/recipes/photo'
import { withUser, type Params } from '@/server/api'
import { config } from '@/server/config'
import { HttpError, json, limit, route } from '@/server/http'
import { LIMITS } from '@/server/ratelimit'

type Ctx = Params<{ id: string }>

/** The photo of a recipe, to its owner only; `?size=small` for the list. */
export const GET = route<Ctx>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  const small = new URL(req.url).searchParams.get('size') === 'small'
  const etag = (id: string) => `"${id}${small ? '-s' : ''}"`
  const asked = req.headers.get('if-none-match')
  const { id, data } = await readRecipePhoto(db, user.id, (await params).id, small, (x) => !!asked?.includes(etag(x)))
  // kept by the browser, but asked for every time: who may see it is decided here
  const headers = { etag: etag(id), 'cache-control': 'private, no-cache', 'x-content-type-options': 'nosniff' }
  if (!data) return new Response(null, { status: 304, headers })
  return new Response(new Uint8Array(data), { headers: { ...headers, 'content-type': 'image/jpeg' } })
})

export const PUT = route<Ctx>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  limit('recipe-photo', user.id, LIMITS.recipePhoto)
  const mb = config().MAX_UPLOAD_MB
  const tooLarge = () => new HttpError(413, 'too_large', `The photo is larger than ${mb} MB`)
  if (Number(req.headers.get('content-length') ?? 0) > mb * 1048576 + 64 * 1024) throw tooLarge()
  let form: FormData
  try {
    form = await req.formData()
  } catch {
    throw new HttpError(400, 'invalid_upload', 'Send the photo as multipart/form-data field "photo"')
  }
  const file = form.get('photo')
  if (!(file instanceof File)) throw new HttpError(400, 'invalid_upload', 'Missing field "photo"')
  if (file.size > mb * 1048576) throw tooLarge()
  return json({ photoId: await setRecipePhoto(db, user.id, (await params).id, Buffer.from(await file.arrayBuffer())) })
})

export const DELETE = route<Ctx>(async (req, { params }) => {
  const { db, user } = await withUser(req)
  await removeRecipePhoto(db, user.id, (await params).id)
  return json({ ok: true })
})
