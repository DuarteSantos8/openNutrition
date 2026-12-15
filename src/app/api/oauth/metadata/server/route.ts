// RFC 8414, served at /.well-known/oauth-authorization-server and /.well-known/openid-configuration
// (rewrites in next.config.ts; MCP clients look in both places).
import { oauthJson } from '@/modules/mcp/oauth/errors'
import { oauthRoute, preflight } from '@/modules/mcp/oauth/http'
import { authorizationServerMetadata } from '@/modules/mcp/oauth/metadata'

export const GET = oauthRoute(async () => oauthJson(authorizationServerMetadata()))

export const OPTIONS = preflight
