// Discovery documents: RFC 9728 (this resource and who issues its tokens) and RFC 8414 (the
// authorization server). Served under /.well-known (next.config.ts rewrites to the routes).
import { issuer, resourceUrl } from '../config'
import { MCP_SCOPES } from '../scopes'

export function protectedResourceMetadata() {
  return {
    resource: resourceUrl(),
    authorization_servers: [issuer()],
    // offline_access is not listed here (MCP spec); the authorization server lists it
    scopes_supported: [...MCP_SCOPES],
    bearer_methods_supported: ['header'],
    resource_name: 'openNutrition',
  }
}

export function authorizationServerMetadata() {
  const i = issuer()
  return {
    issuer: i,
    authorization_endpoint: `${i}/api/oauth/authorize`,
    token_endpoint: `${i}/api/oauth/token`,
    registration_endpoint: `${i}/api/oauth/register`,
    revocation_endpoint: `${i}/api/oauth/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    // offline_access listed so clients ask for it (Claude, ChatGPT); refresh tokens are issued either way
    scopes_supported: [...MCP_SCOPES, 'offline_access'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
    service_documentation: 'https://github.com/DuarteSantos8/openNutrition/blob/main/docs/MCP.md',
  }
}

/** One spelling of a resource URL: lower-case scheme and host (URL does that), no trailing slash, no query. */
export function canonicalResource(raw: string): string | null {
  try {
    const u = new URL(raw)
    if (u.hash || u.search || u.username || u.password) return null
    return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`
  } catch {
    return null
  }
}

export const sameResource = (raw: string) => canonicalResource(raw) === canonicalResource(resourceUrl())
