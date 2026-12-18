import { authorizationServerMetadata } from '@/lib/mcp/oauth/config'
import { oauthJson, oauthPreflight } from '@/lib/mcp/oauth/http'

// RFC 8414 Authorization Server Metadata for MCP OAuth.
export const GET = () => oauthJson(authorizationServerMetadata(), 200, 'public, max-age=3600')
export const OPTIONS = oauthPreflight
