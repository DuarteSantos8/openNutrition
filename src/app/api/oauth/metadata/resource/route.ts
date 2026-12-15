// RFC 9728, served at /.well-known/oauth-protected-resource[/mcp] (rewrite in next.config.ts).
import { oauthJson } from '@/modules/mcp/oauth/errors'
import { oauthRoute, preflight } from '@/modules/mcp/oauth/http'
import { protectedResourceMetadata } from '@/modules/mcp/oauth/metadata'

export const GET = oauthRoute(async () => oauthJson(protectedResourceMetadata()))

export const OPTIONS = preflight
