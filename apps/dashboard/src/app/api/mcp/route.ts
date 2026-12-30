import { NextRequest, NextResponse } from 'next/server'
import { authenticateMcp } from '@/lib/mcp/auth'
import { handleMcpMessage, type JsonRpcRequest, type JsonRpcResponse } from '@/lib/mcp/server'
import { checkRateLimit } from '@/lib/a2a/rate-limit'
import { protectedResourceMetadataUrl } from '@/lib/mcp/oauth/config'
import {
  MCP_IP_LIMIT_PER_MIN as IP_LIMIT_PER_MIN,
  MCP_KEY_LIMIT_PER_MIN as KEY_LIMIT_PER_MIN,
  MCP_MAX_BATCH as MAX_BATCH,
  MCP_MAX_BODY_BYTES as MAX_BODY_BYTES,
} from '@/lib/mcp/limits'

// Newsworthy MCP server (Streamable HTTP, stateless JSON responses).
//
//   POST /api/mcp   Authorization: Bearer nw_mcp_...
//
// Access requires an MCP API key or OAuth token and an active account whose MCP
// access hasn't been switched off by a Newsworthy admin (it is on by default).
// Both are re-checked on every request.

export const runtime = 'nodejs'
export const maxDuration = 60

const baseHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, Accept, MCP-Protocol-Version, Mcp-Session-Id',
  'Access-Control-Expose-Headers': 'WWW-Authenticate',
  'Cache-Control': 'no-store',
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { ...baseHeaders, ...extra } })
}

function httpError(status: number, message: string, extra: Record<string, string> = {}) {
  // A JSON-RPC shaped body so MCP clients can surface the reason.
  return json({ jsonrpc: '2.0', id: null, error: { code: -32000, message } }, status, extra)
}

function clientIp(request: NextRequest): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    request.headers.get('x-real-ip') ||
    '127.0.0.1'
  )
}

// resource_metadata lets OAuth clients discover how to sign in (RFC 9728, MCP
// authorization spec). API-key clients ignore it.
function wwwAuthenticate(oauthError?: string) {
  const parts = [`realm="newsworthy-mcp"`, `resource_metadata="${protectedResourceMetadataUrl()}"`]
  if (oauthError) parts.push(`error="${oauthError}"`)
  return `Bearer ${parts.join(', ')}`
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: baseHeaders })
}

// No server-initiated stream and no sessions: GET/DELETE are not supported.
export async function GET() {
  return httpError(405, 'This MCP server only supports POST', { Allow: 'POST, OPTIONS' })
}
export async function DELETE() {
  return httpError(405, 'This MCP server is stateless; there is no session to delete', { Allow: 'POST, OPTIONS' })
}

export async function POST(request: NextRequest) {
  const ipLimit = checkRateLimit(`mcp-ip:${clientIp(request)}`, IP_LIMIT_PER_MIN)
  if (!ipLimit.allowed) {
    return httpError(429, 'Rate limit exceeded', { 'Retry-After': String(Math.ceil((ipLimit.resetAt - Date.now()) / 1000)) })
  }

  const declared = Number(request.headers.get('content-length') || 0)
  if (declared > MAX_BODY_BYTES) return httpError(413, 'Request body too large')

  const authResult = await authenticateMcp(request)
  if (!authResult.ok) {
    return httpError(
      authResult.status,
      authResult.message,
      authResult.status === 401 ? { 'WWW-Authenticate': wwwAuthenticate(authResult.oauthError) } : {},
    )
  }
  const { ctx } = authResult

  const keyLimit = checkRateLimit(`mcp-key:${ctx.keyId}`, KEY_LIMIT_PER_MIN)
  if (!keyLimit.allowed) {
    return httpError(429, 'Rate limit exceeded for this API key', {
      'Retry-After': String(Math.ceil((keyLimit.resetAt - Date.now()) / 1000)),
    })
  }

  let payload: unknown
  try {
    payload = await request.json()
  } catch {
    return json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }, 400)
  }

  const rateHeaders = { 'X-RateLimit-Remaining': String(keyLimit.remaining), 'X-RateLimit-Reset': String(keyLimit.resetAt) }

  try {
    if (Array.isArray(payload)) {
      if (payload.length === 0 || payload.length > MAX_BATCH) {
        return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: `Batch must contain 1-${MAX_BATCH} messages` } }, 400, rateHeaders)
      }
      const responses: JsonRpcResponse[] = []
      for (const message of payload) {
        const res = await handleMcpMessage(message as JsonRpcRequest, ctx)
        if (res) responses.push(res)
      }
      return responses.length ? json(responses, 200, rateHeaders) : new NextResponse(null, { status: 202, headers: { ...baseHeaders, ...rateHeaders } })
    }

    if (!payload || typeof payload !== 'object') {
      return json({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } }, 400, rateHeaders)
    }

    const res = await handleMcpMessage(payload as JsonRpcRequest, ctx)
    if (!res) return new NextResponse(null, { status: 202, headers: { ...baseHeaders, ...rateHeaders } })
    return json(res, 200, rateHeaders)
  } catch (error) {
    console.error('[MCP] Unhandled error:', error)
    return json({ jsonrpc: '2.0', id: null, error: { code: -32603, message: 'Internal error' } }, 500, rateHeaders)
  }
}
