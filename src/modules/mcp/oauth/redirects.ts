// Where an authorization answer may be sent. https anywhere, plain http only back to this machine
// (native apps and CLIs such as Claude Code, RFC 8252). Registered addresses match exactly; a
// loopback address may come back on any port, because those clients pick a free one each time, but
// it must still be an address that could be registered (no fragment, no credentials).

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])

function parse(uri: string): URL | null {
  if (typeof uri !== 'string' || uri.length > 500) return null
  try {
    return new URL(uri)
  } catch {
    return null
  }
}

export function isLoopback(u: URL): boolean {
  return u.protocol === 'http:' && LOOPBACK.has(u.hostname)
}

export function redirectAllowed(uri: string): boolean {
  const u = parse(uri)
  if (!u || u.hash || uri.includes('#') || u.username || u.password) return false
  return u.protocol === 'https:' || isLoopback(u)
}

export function redirectMatches(registered: readonly string[], given: string): boolean {
  if (registered.includes(given)) return true
  const g = parse(given)
  if (!g || !isLoopback(g) || !redirectAllowed(given)) return false
  return registered.some((r) => {
    const u = parse(r)
    return !!u && isLoopback(u) && u.hostname === g.hostname && u.pathname === g.pathname && u.search === g.search
  })
}
