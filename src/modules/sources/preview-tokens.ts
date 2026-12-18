// Short-lived store binding a checked CSV link to the exact bytes imported. A page at the link can
// change between the preview and the import, so the import uses the bytes the admin checked instead
// of downloading the link a second time.
export interface CsvPreview {
  adminId: string
  url: string
  text: string
  sourceName: string
  expiresAt: number
}

const TTL_MS = 10 * 60_000
const MAX_TOKENS = 8
const MAX_CHARS = 32_000_000

const tokens = new Map<string, CsvPreview>()
let chars = 0

function drop(token: string) {
  const hit = tokens.get(token)
  if (!hit) return
  tokens.delete(token)
  chars -= hit.text.length
}

export function rememberCsvPreview(adminId: string, url: string, text: string, sourceName: string): string {
  const now = Date.now()
  for (const [token, hit] of tokens) if (hit.expiresAt <= now) drop(token)
  while (tokens.size >= MAX_TOKENS || (tokens.size > 0 && chars + text.length > MAX_CHARS)) {
    const oldest = tokens.keys().next().value
    if (oldest === undefined) break
    drop(oldest)
  }
  const token = crypto.randomUUID()
  tokens.set(token, { adminId, url, text, sourceName, expiresAt: now + TTL_MS })
  chars += text.length
  return token
}

/** A token from another admin or URL is not used; it stays available for its own import. */
export function checkedCsvPreview(token: string | undefined, adminId: string, url: string): CsvPreview | null {
  if (!token) return null
  const hit = tokens.get(token)
  if (!hit) return null
  if (hit.expiresAt <= Date.now()) {
    drop(token)
    return null
  }
  if (hit.adminId !== adminId || hit.url !== url) return null
  return hit
}

/** Called once the import committed: a failed import keeps the checked bytes for a retry. */
export function consumeCsvPreview(token: string | undefined) {
  if (token) drop(token)
}

export function clearCsvPreviews() {
  tokens.clear()
  chars = 0
}
