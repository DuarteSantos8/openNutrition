// The MCP endpoint for AI assistants (docs/MCP.md). Everything lives in src/modules/mcp.
import { handleMcp } from '@/modules/mcp/http'

export const POST = handleMcp
export const GET = handleMcp
export const DELETE = handleMcp
export const OPTIONS = handleMcp
