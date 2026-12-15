// What may go into the server log from MCP and OAuth code: the error's kind and its first line, never
// the query parameters a database error carries (they can hold an OAuth state, redirect addresses,
// hashes or diary text).
export function logSafe(e: unknown): string {
  if (!(e instanceof Error)) return 'non-error thrown'
  const first = (e.message ?? '').split(/\r?\n/)[0].replace(/\bparams:.*$/i, '').slice(0, 300)
  return `${e.name}: ${first}`
}
