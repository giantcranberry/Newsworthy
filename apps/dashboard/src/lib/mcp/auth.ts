import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { db } from '@/db'
import { mcpAccountAccess, mcpApiKeys, users, userProfiles } from '@/db/schema'
import { and, eq } from 'drizzle-orm'
import { normalizeScopes, withBaselineScopes, type McpScope } from './scopes'
import { ACCESS_TOKEN_PREFIX } from './oauth/config'
import { verifyAccessToken } from './oauth/tokens'

export const MCP_KEY_PREFIX = 'nw_mcp_'
const KEY_LOOKUP_LENGTH = 16 // "nw_mcp_" + first 9 hex chars

export interface McpContext {
  userId: number
  userEmail: string
  userName: string
  keyId: number
  keyUuid: string
  scopes: McpScope[]
  /** NULL = every brand the account owns; otherwise only these company ids. */
  companyIds: number[] | null
  /** Per-call scratch space the audit log reads (set by requireBrand). */
  audit: { companyId?: number }
}

export type McpAuthResult =
  | { ok: true; ctx: McpContext }
  /** oauthError: RFC 6750 error for WWW-Authenticate, set when an OAuth access token was presented. */
  | { ok: false; status: 401 | 403; message: string; oauthError?: 'invalid_token' }

// ── Key helpers ──

/** 192 bits of randomness, so a plain SHA-256 is the right hash (no bcrypt needed). */
export function generateMcpKey(): string {
  return `${MCP_KEY_PREFIX}${randomBytes(24).toString('hex')}`
}

export function hashMcpKey(key: string): string {
  return createHash('sha256').update(key).digest('hex')
}

export function mcpKeyPrefix(key: string): string {
  return key.substring(0, KEY_LOOKUP_LENGTH)
}

function safeEqualHex(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'hex')
  const bb = Buffer.from(b, 'hex')
  return ab.length === bb.length && ab.length > 0 && timingSafeEqual(ab, bb)
}

/**
 * Pull the key out of the Authorization header: "Bearer nw_mcp_..." or the bare
 * "nw_mcp_..." (some hosted clients, e.g. the OpenAI and xAI APIs, take a token
 * field and don't document whether they add the "Bearer " prefix).
 */
export function extractMcpKey(request: Request): string | null {
  const header = request.headers.get('authorization')
  if (!header) return null
  const parts = header.trim().split(/\s+/)
  let key: string
  if (parts.length === 2 && parts[0].toLowerCase() === 'bearer') key = parts[1]
  else if (parts.length === 1) key = parts[0]
  else return null
  if (!key.startsWith(MCP_KEY_PREFIX) || key.length < 24 || key.length > 128) return null
  return key
}

// ── Account gate ──

/**
 * MCP is on for every account unless a platform admin has switched it off:
 * no mcp_account_access row (null) means on; only enabled = FALSE means off.
 */
export function isMcpAccessOn(enabled: boolean | null | undefined): boolean {
  return enabled !== false
}

/**
 * The account-level requirements, re-checked on every request so that an admin
 * switching MCP off cuts off all of its keys immediately. Multi Brand Features
 * (users.is_agency) is deliberately not part of the gate.
 */
export function accountGateError(user: {
  mcpEnabled: boolean | null // null = no mcp_account_access row, which means on
  isDeleted: boolean
}): string | null {
  if (user.isDeleted) return 'This account is no longer active.'
  if (!isMcpAccessOn(user.mcpEnabled)) {
    return 'MCP access has been turned off for this account. Request it again in the Newsworthy dashboard under Advanced AI Tools → Request MCP Access.'
  }
  return null
}

/** The bearer credential if it is an OAuth access token (nw_mcpat_...). */
function extractAccessToken(request: Request): string | null {
  const parts = (request.headers.get('authorization') ?? '').trim().split(/\s+/)
  if (parts.length !== 2 || parts[0].toLowerCase() !== 'bearer') return null
  return parts[1].startsWith(ACCESS_TOKEN_PREFIX) && parts[1].length <= 128 ? parts[1] : null
}

/**
 * OAuth access tokens (apps connected with "Sign in with Newsworthy"). The
 * token resolves to its connection, an mcp_api_keys row, and from there is
 * treated exactly like an API key, limited to the token's scopes.
 */
async function authenticateAccessToken(token: string): Promise<McpAuthResult> {
  const invalid: McpAuthResult = { ok: false, status: 401, message: 'Invalid or expired access token', oauthError: 'invalid_token' }
  const verified = await verifyAccessToken(token)
  if (!verified) return invalid

  const [connection] = await db.select().from(mcpApiKeys).where(eq(mcpApiKeys.id, verified.keyId)).limit(1)
  if (!connection || !connection.isActive || connection.revokedAt || connection.oauthClientId === null) return invalid
  if (connection.expiresAt && connection.expiresAt.getTime() <= Date.now()) return invalid

  const scopes = normalizeScopes(connection.scopes).filter((s) => verified.scopes.includes(s))
  return contextForKey(connection, withBaselineScopes(scopes))
}

export async function authenticateMcp(request: Request): Promise<McpAuthResult> {
  const key = extractMcpKey(request)
  if (!key) {
    const accessToken = extractAccessToken(request)
    if (accessToken) return authenticateAccessToken(accessToken)
    return { ok: false, status: 401, message: 'Missing or malformed API key. Send "Authorization: Bearer nw_mcp_..."' }
  }

  const candidates = await db
    .select()
    .from(mcpApiKeys)
    .where(and(eq(mcpApiKeys.keyPrefix, mcpKeyPrefix(key)), eq(mcpApiKeys.isActive, true)))

  const hash = hashMcpKey(key)
  const match = candidates.find((c) => safeEqualHex(c.keyHash, hash))
  if (!match || match.revokedAt) {
    return { ok: false, status: 401, message: 'Invalid API key' }
  }
  if (match.expiresAt && match.expiresAt.getTime() <= Date.now()) {
    return { ok: false, status: 401, message: 'This API key has expired' }
  }

  return contextForKey(match, withBaselineScopes(normalizeScopes(match.scopes)))
}

/** Account gate, user lookup and context for a verified key (or OAuth connection). */
async function contextForKey(match: typeof mcpApiKeys.$inferSelect, scopes: McpScope[]): Promise<McpAuthResult> {
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      mcpEnabled: mcpAccountAccess.enabled,
      isDeleted: users.isDeleted,
    })
    .from(users)
    .leftJoin(mcpAccountAccess, eq(mcpAccountAccess.userId, users.id))
    .where(eq(users.id, match.userId))
    .limit(1)

  if (!user) return { ok: false, status: 401, message: 'Invalid API key' }

  const gateError = accountGateError(user)
  if (gateError) return { ok: false, status: 403, message: gateError }

  const profile = await db.query.userProfiles.findFirst({
    where: eq(userProfiles.userId, user.id),
    columns: { firstName: true, lastName: true },
  })
  const userName = [profile?.firstName, profile?.lastName].filter(Boolean).join(' ') || user.email

  // Fire-and-forget; never block a request on bookkeeping.
  db.update(mcpApiKeys)
    .set({ lastUsedAt: new Date() })
    .where(eq(mcpApiKeys.id, match.id))
    .then(() => {})
    .catch(() => {})

  return {
    ok: true,
    ctx: {
      userId: user.id,
      userEmail: user.email,
      userName,
      keyId: match.id,
      keyUuid: match.uuid,
      scopes,
      // Only NULL means "all owned brands". An empty array stays restrictive.
      companyIds: match.companyIds ?? null,
      audit: {},
    },
  }
}
