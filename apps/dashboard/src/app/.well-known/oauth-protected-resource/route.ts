import { protectedResourceMetadata } from '@/lib/mcp/oauth/config'
import { oauthJson, oauthPreflight } from '@/lib/mcp/oauth/http'

// RFC 9728 Protected Resource Metadata for the MCP server (root form).
export const GET = () => oauthJson(protectedResourceMetadata(), 200, 'public, max-age=3600')
export const OPTIONS = oauthPreflight
