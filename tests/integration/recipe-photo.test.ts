// One photo per recipe: only its owner reads or changes it, what is stored is a clean JPEG, and it goes with the recipe.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { eq } from 'drizzle-orm'
import { call, freshDb, signUp } from '../helpers'
import { recipePhotos, recipes } from '@/db/schema'
import { POST as createFood } from '@/app/api/v1/foods/route'
import { GET as list, POST as createRecipe } from '@/app/api/v1/recipes/route'
import { DELETE as deleteRecipe, GET as getRecipe, PUT as putRecipe } from '@/app/api/v1/recipes/[id]/route'
import { DELETE as removePhoto, GET as getPhoto, PUT as putPhoto } from '@/app/api/v1/recipes/[id]/photo/route'
import { GET as exportMe } from '@/app/api/v1/me/export/route'
import { DELETE as deleteMe } from '@/app/api/v1/me/route'
import { LIMITS, resetRateLimits } from '@/server/ratelimit'

let h: Awaited<ReturnType<typeof freshDb>>
let alice: Awaited<ReturnType<typeof signUp>>
let bob: Awaited<ReturnType<typeof signUp>>
let foodId: string

const picture = (color: string, width = 1600, height = 1200) => sharp({ create: { width, height, channels: 3, background: color } })
const formOf = (bytes: Uint8Array, type = 'image/jpeg', name = 'dish.jpg') => {
  const form = new FormData()
  form.append('photo', new File([bytes as BlobPart], name, { type }))
  return form
}
const base = () => ({ name: 'Stew', servings: 2, ingredients: [{ foodId, amount: 100, unit: 'g' }] })
const make = async (more: object = {}, cookie = alice.cookie) => (await call(createRecipe, 'POST', '/x', { cookie, body: { ...base(), ...more } })).json.recipe
const put = (id: string, body: unknown, cookie: string | undefined = alice.cookie) => call(putPhoto, 'PUT', '/x', { cookie, params: { id }, body })
const drop = (id: string, cookie = alice.cookie) => call(removePhoto, 'DELETE', '/x', { cookie, params: { id } })
/** the answer itself, its bytes untouched */
const get = (id: string, { cookie = alice.cookie, small = false, headers = {} as Record<string, string> } = {}) =>
  getPhoto(new Request(`http://localhost/x${small ? '?size=small' : ''}`, { headers: { ...headers, ...(cookie ? { cookie } : {}) } }), { params: Promise.resolve({ id }) })
const bytesOf = async (r: Response) => Buffer.from(await r.arrayBuffer())
const rows = () => h.db.select({ id: recipePhotos.recipeId }).from(recipePhotos)
const mainColor = async (jpeg: Buffer) => (await sharp(jpeg).stats()).dominant

beforeAll(async () => {
  h = await freshDb()
  alice = await signUp('alice')
  bob = await signUp('bob')
  foodId = (await call(createFood, 'POST', '/x', { cookie: alice.cookie, body: { name: 'Carrot', basisUnit: 'g', nutrients: { energy: 40 } } })).json.food.id
})
beforeEach(() => resetRateLimits())
afterAll(() => h.close())

describe('a photo on a recipe', () => {
  it('is stored small, upright and without the place it was taken at', async () => {
    const r = await make()
    expect(r.photoId).toBeNull()
    expect((await get(r.id)).status).toBe(404)
    const raw = await picture('#c03020').jpeg().withExif({ IFD0: { Copyright: 'secret-marker' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '47/1 22/1 0/1' } }).withMetadata({ orientation: 6 }).toBuffer()
    expect((await sharp(raw).metadata()).exif).toBeDefined()

    const saved = await put(r.id, formOf(raw))
    expect(saved.status).toBe(200)
    expect(saved.json.photoId).toMatch(/^[0-9a-f-]{36}$/)

    const res = await get(r.id)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toBe('private, no-cache')
    const meta = await sharp(await bytesOf(res)).metadata()
    // orientation 6 is a quarter turn: 1600x1200 comes out standing
    expect([meta.format, meta.width, meta.height]).toEqual(['jpeg', 960, 1280])
    expect(meta.exif).toBeUndefined()
    expect(meta.orientation).toBeUndefined()

    const small = await sharp(await bytesOf(await get(r.id, { small: true }))).metadata()
    expect([small.width, small.height, small.exif]).toEqual([192, 256, undefined])
  })

  it('shows in the recipe and in the list, without its bytes', async () => {
    const r = await make()
    const { photoId } = (await put(r.id, formOf(await picture('#208040').png().toBuffer(), 'image/png'))).json
    const one = await call(getRecipe, 'GET', '/x', { cookie: alice.cookie, params: { id: r.id } })
    expect(one.json.recipe.photoId).toBe(photoId)
    const all = (await call(list, 'GET', '/x', { cookie: alice.cookie })).json.items
    expect(all.find((x: { id: string }) => x.id === r.id).photoId).toBe(photoId)
    expect(JSON.stringify(all).length).toBeLessThan(20_000)
    // saving the recipe leaves it alone
    const saved = await call(putRecipe, 'PUT', '/x', { cookie: alice.cookie, params: { id: r.id }, body: { ...base(), name: 'Better stew' } })
    expect(saved.json.recipe.photoId).toBe(photoId)
  })

  it('is asked for again only when it changed', async () => {
    const r = await make()
    await put(r.id, formOf(await picture('#111111').jpeg().toBuffer()))
    const etag = (await get(r.id)).headers.get('etag')!
    expect((await get(r.id, { headers: { 'if-none-match': etag } })).status).toBe(304)
    expect((await get(r.id, { small: true, headers: { 'if-none-match': etag } })).status).toBe(200)
    // a copy in the browser is no way around the check
    expect((await get(r.id, { cookie: bob.cookie, headers: { 'if-none-match': etag } })).status).toBe(404)
    await put(r.id, formOf(await picture('#eeeeee').jpeg().toBuffer()))
    expect((await get(r.id, { headers: { 'if-none-match': etag } })).status).toBe(200)
  })

  it('can be replaced and removed', async () => {
    const r = await make()
    const first = (await put(r.id, formOf(await picture('#e01010').jpeg().toBuffer()))).json.photoId
    const second = (await put(r.id, formOf(await picture('#1010e0').webp().toBuffer(), 'image/webp'))).json.photoId
    expect(second).not.toBe(first)
    const c = await mainColor(await bytesOf(await get(r.id)))
    expect(c.b).toBeGreaterThan(c.r)
    expect(await h.db.select({ id: recipePhotos.id }).from(recipePhotos).where(eq(recipePhotos.recipeId, r.id))).toEqual([{ id: second }])

    expect((await drop(r.id)).status).toBe(200)
    expect((await get(r.id)).status).toBe(404)
    expect((await call(getRecipe, 'GET', '/x', { cookie: alice.cookie, params: { id: r.id } })).json.recipe.photoId).toBeNull()
    // twice does no harm
    expect((await drop(r.id)).status).toBe(200)
  })

  it('counts as a change of the recipe, so undoing an import leaves it there', async () => {
    const r = await make()
    await put(r.id, formOf(await picture('#445566').jpeg().toBuffer()))
    const [row] = await h.db.select().from(recipes).where(eq(recipes.id, r.id))
    expect(row.updatedAt.getTime()).toBeGreaterThan(row.createdAt.getTime())
  })
})

describe('who may', () => {
  it('nobody but the owner sees, changes or removes it', async () => {
    const r = await make()
    const jpeg = await picture('#abcdef').jpeg().toBuffer()
    const { photoId } = (await put(r.id, formOf(jpeg))).json
    expect((await get(r.id, { cookie: bob.cookie })).status).toBe(404)
    expect((await get(r.id, { cookie: bob.cookie, small: true })).status).toBe(404)
    expect((await put(r.id, formOf(jpeg), bob.cookie)).status).toBe(404)
    expect((await drop(r.id, bob.cookie)).status).toBe(404)
    expect((await get(r.id, { cookie: '' })).status).toBe(401)
    expect((await put(r.id, formOf(jpeg), '')).status).toBe(401)
    expect((await call(getRecipe, 'GET', '/x', { cookie: alice.cookie, params: { id: r.id } })).json.recipe.photoId).toBe(photoId)
  })
})

describe('what is turned away', () => {
  let id: string
  beforeAll(async () => {
    id = (await make()).id
  })
  it('a file that is no photo, whatever it calls itself', async () => {
    for (const bytes of [Buffer.from('<script>alert(1)</script>'), Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'), await picture('#fff', 20, 20).gif().toBuffer()]) {
      const r = await put(id, formOf(bytes))
      expect([r.status, r.json.error.code]).toEqual([415, 'unsupported_image'])
    }
  })
  it('a photo that breaks off', async () => {
    const whole = await picture('#336699').png().toBuffer()
    const r = await put(id, formOf(whole.subarray(0, whole.length / 2)))
    expect([r.status, r.json.error.code]).toEqual([415, 'unsupported_image'])
  })
  it('one that is too large, an empty one and none at all', async () => {
    expect((await put(id, formOf(Buffer.alloc(10 * 1048576 + 1)))).status).toBe(413)
    expect((await put(id, formOf(Buffer.alloc(0)))).status).toBe(400)
    expect((await put(id, new FormData())).status).toBe(400)
    expect((await put(id, { photo: 'https://example.test/dish.jpg' })).status).toBe(400)
  })
  it('and the photo from before stays', async () => {
    await put(id, formOf(await picture('#808000').jpeg().toBuffer()))
    expect((await put(id, formOf(Buffer.from('nope')))).status).toBe(415)
    expect((await get(id)).status).toBe(200)
  })
})

describe('copy, export and the end', () => {
  it('a duplicate has its own photo', async () => {
    const r = await make()
    const { photoId } = (await put(r.id, formOf(await picture('#e01010').jpeg().toBuffer()))).json
    const copy = await make({ name: 'Stew (copy)', photoFrom: r.id })
    expect(copy.photoId).toMatch(/^[0-9a-f-]{36}$/)
    expect(copy.photoId).not.toBe(photoId)
    await drop(r.id)
    expect((await get(copy.id)).status).toBe(200)
    expect((await get(copy.id, { small: true })).status).toBe(200)
  })
  it("never copies somebody else's", async () => {
    const r = await make()
    await put(r.id, formOf(await picture('#e01010').jpeg().toBuffer()))
    const food = (await call(createFood, 'POST', '/x', { cookie: bob.cookie, body: { name: 'Leek', basisUnit: 'g', nutrients: { energy: 30 } } })).json.food.id
    const theirs = await make({ ingredients: [{ foodId: food, amount: 10, unit: 'g' }], photoFrom: r.id }, bob.cookie)
    expect(theirs.photoId).toBeNull()
  })
  it('a copy counts as an upload', async () => {
    const r = await make()
    await put(r.id, formOf(await picture('#e01010').jpeg().toBuffer()))
    const body = { name: 'Copy', servings: 1, ingredients: [{ foodId, amount: 10, unit: 'g' }] }
    let last = 201
    for (let i = 0; i < LIMITS.recipePhoto.max && last === 201; i++) last = (await call(createRecipe, 'POST', '/x', { cookie: alice.cookie, body: { ...body, photoFrom: r.id } })).status
    expect(last).toBe(429)
    expect((await call(createRecipe, 'POST', '/x', { cookie: alice.cookie, body })).status).toBe(201)
  })
  it('is in the JSON export', async () => {
    const r = await make({ name: 'Exported' })
    await put(r.id, formOf(await picture('#e01010').jpeg().toBuffer()))
    const plain = await make({ name: 'Plain' })
    const out = (await call(exportMe, 'GET', '/x', { cookie: alice.cookie })).json.recipes as { id: string; photo: { type: string; base64: string } | null }[]
    const photo = out.find((x) => x.id === r.id)!.photo!
    expect(photo.type).toBe('image/jpeg')
    expect(Buffer.from(photo.base64, 'base64').equals(await bytesOf(await get(r.id)))).toBe(true)
    expect(out.find((x) => x.id === plain.id)!.photo).toBeNull()
  })
  it('goes with the recipe, and with the account', async () => {
    const r = await make()
    await put(r.id, formOf(await picture('#e01010').jpeg().toBuffer()))
    await call(deleteRecipe, 'DELETE', '/x', { cookie: alice.cookie, params: { id: r.id } })
    expect((await get(r.id)).status).toBe(404)
    expect((await rows()).some((x) => x.id === r.id)).toBe(false)
    expect((await rows()).length).toBeGreaterThan(0)
    expect((await call(deleteMe, 'DELETE', '/x', { cookie: alice.cookie, body: { password: 'correct horse battery' } })).status).toBe(200)
    expect(await rows()).toEqual([])
  })
})
