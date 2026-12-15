// OAuth protocol errors (RFC 6749 section 5.2): a code from the spec and a sentence for people.
export class OAuthError extends Error {
  constructor(
    public error: string,
    public description: string,
    public status = 400,
  ) {
    super(description)
  }
}

export function oauthJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', pragma: 'no-cache' } })
}

export function oauthErrorResponse(e: OAuthError): Response {
  return oauthJson({ error: e.error, error_description: e.description }, e.status)
}
