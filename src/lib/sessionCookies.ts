export const SESSION_COOKIE = 'on_session'
export const OIDC_SESSION_COOKIE_PREFIX = '__Host-on_oidc_session_'
export const OIDC_SESSION_COOKIE_LOOKUP_LIMIT = 16

const oidcSessionCookiePattern = new RegExp(
  String.raw`(?:^|;\s*)(${OIDC_SESSION_COOKIE_PREFIX}\d{13}_[A-Za-z0-9_-]{12})=([A-Za-z0-9_-]{43})(?=;|$)`,
  'g',
)

/** Prefer the most recently issued names when examining a subset of the cookies. */
export function oidcSessionCookies(req: Request, limit = OIDC_SESSION_COOKIE_LOOKUP_LIMIT) {
  return Array.from((req.headers.get('cookie') ?? '').matchAll(oidcSessionCookiePattern), ([, name, token]) => ({ name, token }))
    .sort((a, b) => b.name.localeCompare(a.name))
    .slice(0, limit)
}
