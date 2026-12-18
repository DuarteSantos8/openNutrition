import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchPublicText } from '../../local/shims/publicFetch'

afterEach(() => vi.unstubAllGlobals())

describe('the on-phone page fetcher', () => {
  it('refuses links that are not http or https', async () => {
    await expect(fetchPublicText('file:///etc/passwd')).rejects.toMatchObject({ status: 400, code: 'bad_url' })
  })

  it('says clearly when the site cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new Error('CORS')
    }))
    await expect(fetchPublicText('https://example.test/foods.csv')).rejects.toMatchObject({ status: 502, code: 'fetch_failed' })
  })

  it('refuses a body over the size limit instead of truncating it', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Name,kcal\nLong,1\n' + 'x'.repeat(100), { status: 200 })))
    await expect(fetchPublicText('https://example.test/foods.csv', { maxBytes: 20 })).rejects.toMatchObject({ status: 413, code: 'too_large' })
  })

  it('counts response bytes, so a multi-byte body over the limit is refused too', async () => {
    // 10 characters, 20 bytes in UTF-8
    vi.stubGlobal('fetch', vi.fn(async () => new Response('é'.repeat(10), { status: 200 })))
    await expect(fetchPublicText('https://example.test/foods.csv', { maxBytes: 15 })).rejects.toMatchObject({ status: 413, code: 'too_large' })
    await expect(fetchPublicText('https://example.test/foods.csv', { maxBytes: 20 })).resolves.toEqual({ url: 'https://example.test/foods.csv', text: 'é'.repeat(10) })
  })
})
