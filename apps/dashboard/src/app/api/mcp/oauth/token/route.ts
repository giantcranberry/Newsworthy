import { checkRateLimit } from '@/lib/a2a/rate-limit'
import { OAuthError, authenticateClient } from '@/lib/mcp/oauth/clients'
import { clientIp, oauthErrorResponse, oauthJson, oauthPreflight, readForm } from '@/lib/mcp/oauth/http'
import { exchangeAuthorizationCode, refreshAccessToken } from '@/lib/mcp/oauth/tokens'

// OAuth token endpoint for MCP: authorization_code (PKCE S256) and refresh_token.

export const runtime = 'nodejs'
// Hosted clients refresh every user's tokens from a few shared IPs, so keep this generous.
const TOKEN_REQUESTS_PER_MIN = 300

export const OPTIONS = oauthPreflight

export async function POST(request: Request) {
  if (!checkRateLimit(`mcp-oauth-token:${clientIp(request)}`, TOKEN_REQUESTS_PER_MIN).allowed) {
    return oauthJson({ error: 'slow_down', error_description: 'Too many requests; try again shortly' }, 429)
  }
  try {
    const form = await readForm(request)
    const client = await authenticateClient(request, form)
    switch (form.get('grant_type')) {
      case 'authorization_code':
        return oauthJson(await exchangeAuthorizationCode(client, form))
      case 'refresh_token':
        return oauthJson(await refreshAccessToken(client, form))
      default:
        throw new OAuthError('unsupported_grant_type', 'grant_type must be authorization_code or refresh_token')
    }
  } catch (err) {
    return oauthErrorResponse(err)
  }
}
