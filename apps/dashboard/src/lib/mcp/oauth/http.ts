import { NextResponse } from 'next/server'
import { OAuthError } from './clients'

// Responses for the OAuth endpoints. They are called by MCP clients, some of
// them browser-based, so CORS is open; nothing here relies on cookies.

export const OAUTH_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, MCP-Protocol-Version',
}

export function oauthJson(body: unknown, status = 200, cache = 'no-store') {
  return NextResponse.json(body, { status, headers: { ...OAUTH_CORS_HEADERS, 'Cache-Control': cache, Pragma: 'no-cache' } })
}

export function oauthErrorResponse(err: unknown) {
  if (err instanceof OAuthError) {
    const headers: Record<string, string> = { ...OAUTH_CORS_HEADERS, 'Cache-Control': 'no-store' }
    if (err.status === 401) headers['WWW-Authenticate'] = 'Basic realm="newsworthy-mcp"'
    return NextResponse.json({ error: err.error, error_description: err.message }, { status: err.status, headers })
  }
  console.error('[MCP OAuth] unexpected error:', err)
  return oauthJson({ error: 'server_error', error_description: 'Something went wrong' }, 500)
}

export const oauthPreflight = () => new NextResponse(null, { status: 204, headers: OAUTH_CORS_HEADERS })

export function clientIp(request: Request): string {
  return request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || request.headers.get('x-real-ip') || '127.0.0.1'
}

/** Read an application/x-www-form-urlencoded body (JSON is also accepted, leniently). */
export async function readForm(request: Request): Promise<URLSearchParams> {
  const type = request.headers.get('content-type') ?? ''
  if (type.includes('application/json')) {
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const form = new URLSearchParams()
    for (const [k, v] of Object.entries(body ?? {})) if (typeof v === 'string') form.set(k, v)
    return form
  }
  return new URLSearchParams(await request.text())
}
