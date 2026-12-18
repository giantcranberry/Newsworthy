import { authenticateClient } from '@/lib/mcp/oauth/clients'
import { oauthErrorResponse, oauthJson, oauthPreflight, readForm } from '@/lib/mcp/oauth/http'
import { revokeToken } from '@/lib/mcp/oauth/tokens'

// Token revocation (RFC 7009). Revoking a refresh token disconnects the app.

export const runtime = 'nodejs'

export const OPTIONS = oauthPreflight

export async function POST(request: Request) {
  try {
    const form = await readForm(request)
    const client = await authenticateClient(request, form)
    await revokeToken(client, form.get('token') ?? '')
    return oauthJson({})
  } catch (err) {
    return oauthErrorResponse(err)
  }
}
