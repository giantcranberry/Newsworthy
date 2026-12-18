import { checkRateLimit } from '@/lib/a2a/rate-limit'
import { OAuthError, registerClient } from '@/lib/mcp/oauth/clients'
import { clientIp, oauthErrorResponse, oauthJson, oauthPreflight } from '@/lib/mcp/oauth/http'

// Dynamic Client Registration (RFC 7591) for MCP clients. Registering grants
// nothing by itself: every connection still needs a signed-in user's consent.

export const runtime = 'nodejs'
// Hosted clients (ChatGPT, Claude) register from a few shared IPs, so keep this generous.
const REGISTRATIONS_PER_MIN = 30

export const OPTIONS = oauthPreflight

export async function POST(request: Request) {
  if (!checkRateLimit(`mcp-oauth-register:${clientIp(request)}`, REGISTRATIONS_PER_MIN).allowed) {
    return oauthJson({ error: 'slow_down', error_description: 'Too many registrations; try again shortly' }, 429)
  }
  try {
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      throw new OAuthError('invalid_client_metadata', 'Body must be a JSON object')
    }
    return oauthJson(await registerClient(body as Record<string, unknown>), 201)
  } catch (err) {
    return oauthErrorResponse(err)
  }
}
