// src/server/publicFetch.ts for the on-phone build. On a server this guards the home network from
// a pasted link; on the phone the request is the phone's own, like any link opened in a browser,
// and the web view only lets it through when the other site allows it (CORS).
import { HttpError } from '@/server/http'

export function isPrivateAddress(): boolean {
  return false
}

export async function fetchPublicText(raw: string, { maxBytes = 2_000_000, timeoutMs = 10_000, accept = 'text/html,application/xhtml+xml' } = {}): Promise<{ url: string; text: string }> {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new HttpError(400, 'bad_url', 'That is not a web address')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new HttpError(400, 'bad_url', 'Only http and https links are fetched')
  let res: Response
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), credentials: 'omit', headers: { accept } })
  } catch {
    throw new HttpError(502, 'fetch_failed', 'Could not reach that page from the phone. Paste the ingredient list instead.')
  }
  if (!res.ok) throw new HttpError(502, 'fetch_failed', `The page answered ${res.status}`)
  // count response bytes, not UTF-16 code units, and stop reading as soon as the limit is passed
  const reader = res.body?.getReader()
  if (!reader) {
    const buf = new Uint8Array(await res.arrayBuffer())
    if (buf.byteLength > maxBytes) throw new HttpError(413, 'too_large', 'That page is too large')
    return { url: res.url || url.toString(), text: new TextDecoder().decode(buf) }
  }
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (!value?.byteLength) continue
    size += value.byteLength
    if (size > maxBytes) {
      await reader.cancel().catch(() => {})
      throw new HttpError(413, 'too_large', 'That page is too large')
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return { url: res.url || url.toString(), text: new TextDecoder().decode(bytes) }
}
