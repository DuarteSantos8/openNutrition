// What the page and the worker say to each other.
export interface LocalRequest {
  id: number
  method: string
  /** path and query, as the page would have asked a server: /api/v1/me?x=1 */
  url: string
  headers: [string, string][]
  body: ArrayBuffer | null
}

export interface LocalResponse {
  id: number
  status: number
  headers: [string, string][]
  body: ArrayBuffer | null
}

export type FromWorker = { type: 'response'; res: LocalResponse } | { type: 'boot'; step: string } | { type: 'boot-error'; message: string }
export type ToWorker = { type: 'request'; req: LocalRequest } | { type: 'abort'; id: number }

/**
 * A page-made Request carries no Accept-Language (the browser adds it only on the network), so the
 * worker fills it from the phone's languages: the local account is made in the phone's language.
 */
export function withLanguages(headers: Headers, languages: readonly string[] | undefined): Headers {
  if (!headers.has('accept-language') && languages?.length) headers.set('accept-language', languages.join(','))
  return headers
}
