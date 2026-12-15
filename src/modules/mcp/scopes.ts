// What an AI assistant may do, granted by the person on the consent screen. Each tool needs one of
// these, checked on every call (src/modules/mcp/server.ts); the catalogue is separate from the
// diary because it is shared with everyone on the server.
export const MCP_SCOPES = ['nutrition:read', 'nutrition:write', 'nutrition:delete', 'targets:write', 'catalogue:write'] as const
export type McpScope = (typeof MCP_SCOPES)[number]

export const isMcpScope = (s: string): s is McpScope => (MCP_SCOPES as readonly string[]).includes(s)

/** A space separated scope string: known scopes only, in the canonical order, no duplicates. */
export function parseScopes(raw: string | undefined | null): McpScope[] {
  const asked = new Set((raw ?? '').split(/\s+/).filter(Boolean))
  return MCP_SCOPES.filter((s) => asked.has(s))
}
