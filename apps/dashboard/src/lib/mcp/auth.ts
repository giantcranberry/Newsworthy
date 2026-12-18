import { createHash, randomBytes, timingSafeEqual } from 'crypto'
import { db } from '@/db'
import { mcpAccountAccess, mcpApiKeys, users, userProfiles } from '@/db/schema'
import { and, eq } from 'drizzle-orm'
import { normalizeScopes, type McpScope } from './scopes'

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
  | { ok: false; status: 401 | 403; message: string }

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
 * The account-level requirements, re-checked on every request so that an admin
 * switching MCP off (or an account losing agency features) cuts off all of its
 * keys immediately.
 */
export function accountGateError(user: {
  isAgency: boolean
  mcpEnabled: boolean | null // null = no mcp_account_access row
  isDeleted: boolean
}): string | null {
  if (user.isDeleted) return 'This account is no longer active.'
  if (!user.isAgency) {
    return 'MCP access requires an agency account. Enable Agency Features in your profile first.'
  }
  if (!user.mcpEnabled) {
    return 'MCP access has not been enabled for this account. Contact Newsworthy to have it turned on.'
  }
  return null
}

export async function authenticateMcp(request: Request): Promise<McpAuthResult> {
  const key = extractMcpKey(request)
  if (!key) {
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

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      isAgency: users.isAgency,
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
      scopes: normalizeScopes(match.scopes),
      // Only NULL means "all owned brands". An empty array stays restrictive.
      companyIds: match.companyIds ?? null,
      audit: {},
    },
  }
}
