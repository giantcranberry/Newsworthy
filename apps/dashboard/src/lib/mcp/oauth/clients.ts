import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { eq } from 'drizzle-orm'
import { db } from '@/db'
import { mcpOauthClients } from '@/db/schema'
import { assertPublicUrl } from '../images'
import { CIMD_REFRESH_SECONDS } from './config'

export type OAuthClient = typeof mcpOauthClients.$inferSelect

/** An OAuth error with the RFC 6749 / 7591 error code to return. */
export class OAuthError extends Error {
  constructor(
    public readonly error: string,
    message: string,
    public readonly status = 400,
  ) {
    super(message)
    this.name = 'OAuthError'
  }
}

export const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')

export function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex')
  const bb = Buffer.from(b, 'hex')
  return ab.length === bb.length && ab.length > 0 && timingSafeEqual(ab, bb)
}

// ── redirect URIs ──

const MAX_REDIRECT_URIS = 10
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1'])
const FORBIDDEN_SCHEMES = new Set(['javascript:', 'data:', 'file:', 'vbscript:', 'blob:', 'about:', 'ftp:', 'ws:', 'wss:'])

/**
 * Whether a redirect URI may be registered: https anywhere, http only on
 * loopback (RFC 8252), or a private-use scheme for native apps (cursor://...).
 * No fragments, no credentials.
 */
export function isAllowedRedirectUri(raw: string): boolean {
  if (typeof raw !== 'string' || raw.length === 0 || raw.length > 2000) return false
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return false
  }
  if (url.hash || url.username || url.password) return false
  if (url.protocol === 'https:') return !!url.hostname
  if (url.protocol === 'http:') return LOOPBACK_HOSTS.has(url.hostname)
  if (FORBIDDEN_SCHEMES.has(url.protocol)) return false
  return /^[a-z][a-z0-9+.-]*:$/.test(url.protocol)
}

/**
 * Whether `requested` matches a registered redirect URI: exact match, except
 * that loopback http URIs may use any port (RFC 8252 §7.3).
 */
export function matchesRegisteredRedirect(registered: string[], requested: string): boolean {
  if (registered.includes(requested)) return true
  let req: URL
  try {
    req = new URL(requested)
  } catch {
    return false
  }
  if (req.protocol !== 'http:' || !LOOPBACK_HOSTS.has(req.hostname)) return false
  return registered.some((r) => {
    try {
      const reg = new URL(r)
      return (
        reg.protocol === 'http:' &&
        reg.hostname === req.hostname &&
        reg.pathname === req.pathname &&
        reg.search === req.search
      )
    } catch {
      return false
    }
  })
}

function validateRedirectUris(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new OAuthError('invalid_redirect_uri', 'redirect_uris must be a non-empty array')
  }
  if (value.length > MAX_REDIRECT_URIS) {
    throw new OAuthError('invalid_redirect_uri', `At most ${MAX_REDIRECT_URIS} redirect_uris are allowed`)
  }
  for (const uri of value) {
    if (!isAllowedRedirectUri(uri)) {
      throw new OAuthError('invalid_redirect_uri', `redirect_uri not allowed: ${String(uri).slice(0, 200)}`)
    }
  }
  return [...new Set(value as string[])]
}

const optionalHttpsUrl = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > 500) return null
  try {
    return new URL(value).protocol === 'https:' ? value : null
  } catch {
    return null
  }
}

const clientName = (value: unknown) =>
  (typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, 200) : '') || 'MCP client'

// ── Dynamic Client Registration (RFC 7591) ──

const AUTH_METHODS = ['none', 'client_secret_basic', 'client_secret_post'] as const

export async function registerClient(body: Record<string, unknown>) {
  const redirectUris = validateRedirectUris(body.redirect_uris)

  const method = (body.token_endpoint_auth_method ?? 'client_secret_basic') as string
  if (!(AUTH_METHODS as readonly string[]).includes(method)) {
    throw new OAuthError('invalid_client_metadata', `token_endpoint_auth_method must be one of ${AUTH_METHODS.join(', ')}`)
  }
  const grantTypes = (body.grant_types ?? ['authorization_code']) as unknown
  if (!Array.isArray(grantTypes) || grantTypes.some((g) => g !== 'authorization_code' && g !== 'refresh_token')) {
    throw new OAuthError('invalid_client_metadata', 'grant_types may only contain authorization_code and refresh_token')
  }
  const responseTypes = (body.response_types ?? ['code']) as unknown
  if (!Array.isArray(responseTypes) || responseTypes.some((r) => r !== 'code')) {
    throw new OAuthError('invalid_client_metadata', 'response_types may only contain code')
  }

  const clientId = `nwmcp_${randomBytes(16).toString('hex')}`
  const clientSecret = method === 'none' ? null : `nwmcps_${randomBytes(32).toString('hex')}`

  const [row] = await db
    .insert(mcpOauthClients)
    .values({
      clientId,
      clientSecretHash: clientSecret ? sha256(clientSecret) : null,
      clientName: clientName(body.client_name),
      clientUri: optionalHttpsUrl(body.client_uri),
      logoUri: optionalHttpsUrl(body.logo_uri),
      redirectUris,
      tokenEndpointAuthMethod: method,
      registrationType: 'dcr',
      metadata: { software_id: body.software_id ?? null, software_version: body.software_version ?? null, scope: body.scope ?? null },
    })
    .returning()

  return {
    client_id: row.clientId,
    ...(clientSecret ? { client_secret: clientSecret, client_secret_expires_at: 0 } : {}),
    client_id_issued_at: Math.floor(row.createdAt.getTime() / 1000),
    client_name: row.clientName,
    ...(row.clientUri ? { client_uri: row.clientUri } : {}),
    ...(row.logoUri ? { logo_uri: row.logoUri } : {}),
    redirect_uris: row.redirectUris,
    token_endpoint_auth_method: row.tokenEndpointAuthMethod,
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
  }
}

// ── Client ID Metadata Documents ──

const CIMD_MAX_BYTES = 16 * 1024
const CIMD_TIMEOUT_MS = 5000

/** A client_id that is an https URL with a path is a Client ID Metadata Document. */
export function isMetadataDocumentClientId(clientId: string): boolean {
  try {
    const url = new URL(clientId)
    return url.protocol === 'https:' && url.pathname.length > 1 && !url.hash
  } catch {
    return false
  }
}

async function fetchMetadataDocument(clientId: string): Promise<Record<string, unknown>> {
  let url: URL
  try {
    url = await assertPublicUrl(clientId, 'client_id')
  } catch (err) {
    throw new OAuthError('invalid_client', (err as Error).message)
  }
  const res = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(CIMD_TIMEOUT_MS),
    headers: { Accept: 'application/json', 'User-Agent': 'NewsworthyMCP/1.0' },
  }).catch(() => {
    throw new OAuthError('invalid_client', 'Could not fetch the client metadata document')
  })
  if (!res.ok) throw new OAuthError('invalid_client', `Client metadata document responded with HTTP ${res.status}`)
  const text = await res.text()
  if (text.length > CIMD_MAX_BYTES) throw new OAuthError('invalid_client', 'Client metadata document is too large')
  try {
    const doc = JSON.parse(text)
    if (!doc || typeof doc !== 'object' || Array.isArray(doc)) throw new Error('not an object')
    return doc
  } catch {
    throw new OAuthError('invalid_client', 'Client metadata document is not valid JSON')
  }
}

/** Whether a client metadata document allows public-client authentication ("none"). */
export function supportsPublicAuth(doc: Record<string, unknown>): boolean {
  const preferred = doc.token_endpoint_auth_method
  const supported = doc.token_endpoint_auth_methods_supported
  if (preferred === undefined && supported === undefined) return true // RFC 7591 default for CIMD clients here
  if (preferred === 'none') return true
  return Array.isArray(supported) && supported.includes('none')
}

async function upsertFromMetadataDocument(clientId: string): Promise<OAuthClient> {
  const doc = await fetchMetadataDocument(clientId)
  if (doc.client_id !== clientId) {
    throw new OAuthError('invalid_client', 'client_id in the metadata document does not match its URL')
  }
  // We only accept public clients (PKCE, no client authentication) from
  // metadata documents. A document may prefer another method but still list
  // "none" among the methods it supports (ChatGPT prefers private_key_jwt and
  // supports none); the client then picks "none" because that is all we
  // advertise for it.
  if (!supportsPublicAuth(doc)) {
    throw new OAuthError(
      'invalid_client',
      'This app must support token_endpoint_auth_method "none" (a public client with PKCE) to connect with a metadata document',
    )
  }
  const values = {
    clientName: clientName(doc.client_name),
    clientUri: optionalHttpsUrl(doc.client_uri),
    logoUri: optionalHttpsUrl(doc.logo_uri),
    redirectUris: validateRedirectUris(doc.redirect_uris),
    tokenEndpointAuthMethod: 'none',
    metadata: { software_id: doc.software_id ?? null, software_version: doc.software_version ?? null },
    fetchedAt: new Date(),
  }
  const [row] = await db
    .insert(mcpOauthClients)
    .values({ clientId, registrationType: 'cimd', ...values })
    .onConflictDoUpdate({ target: mcpOauthClients.clientId, set: values })
    .returning()
  return row
}

// ── lookup & authentication ──

/** Resolve an active client by client_id, reading (or refreshing) a metadata document when needed. */
export async function getClient(clientId: string): Promise<OAuthClient | null> {
  if (!clientId || clientId.length > 255) return null
  const existing = await db.query.mcpOauthClients.findFirst({ where: eq(mcpOauthClients.clientId, clientId) })

  if (isMetadataDocumentClientId(clientId)) {
    const stale = !existing?.fetchedAt || Date.now() - existing.fetchedAt.getTime() > CIMD_REFRESH_SECONDS * 1000
    if (!existing || stale) {
      try {
        const fresh = await upsertFromMetadataDocument(clientId)
        return fresh.isActive ? fresh : null
      } catch (err) {
        // Keep using a previously valid document if a refresh fails.
        if (existing?.isActive) return existing
        throw err
      }
    }
  }
  return existing?.isActive ? existing : null
}

/**
 * Authenticate the client on the token/revocation endpoints: HTTP Basic or
 * client_id/client_secret in the body. Public clients send client_id only.
 */
export async function authenticateClient(request: Request, form: URLSearchParams): Promise<OAuthClient> {
  let clientId = form.get('client_id') ?? ''
  let clientSecret = form.get('client_secret')

  const header = request.headers.get('authorization')
  if (header?.toLowerCase().startsWith('basic ')) {
    try {
      const decoded = Buffer.from(header.slice(6).trim(), 'base64').toString('utf8')
      const i = decoded.indexOf(':')
      if (i < 0) throw new Error('bad basic')
      clientId = decodeURIComponent(decoded.slice(0, i))
      clientSecret = decodeURIComponent(decoded.slice(i + 1))
    } catch {
      throw new OAuthError('invalid_client', 'Malformed client credentials', 401)
    }
  }

  if (!clientId) throw new OAuthError('invalid_client', 'client_id is required', 401)
  const client = await getClient(clientId).catch(() => null)
  if (!client) throw new OAuthError('invalid_client', 'Unknown client', 401)

  if (client.tokenEndpointAuthMethod !== 'none') {
    if (!clientSecret || !client.clientSecretHash || !safeEqualHex(client.clientSecretHash, sha256(clientSecret))) {
      throw new OAuthError('invalid_client', 'Client authentication failed', 401)
    }
  }
  return client
}

/** Host shown to the user on the consent screen, so they can see where they are being sent. */
export function redirectHost(redirectUri: string): string {
  try {
    const url = new URL(redirectUri)
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.host : `${url.protocol}//`
  } catch {
    return redirectUri.slice(0, 80)
  }
}
