import { createHash, randomBytes } from 'crypto'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'
import { db } from '@/db'
import { mcpAccountAccess, mcpApiKeys, mcpOauthCodes, mcpOauthTokens, users } from '@/db/schema'
import { accountGateError } from '../auth'
import { normalizeScopes, type McpScope } from '../scopes'
import { OAuthError, sha256, type OAuthClient } from './clients'
import { isValidCodeVerifier } from './authorize'
import {
  ACCESS_TOKEN_PREFIX,
  ACCESS_TOKEN_TTL_SECONDS,
  AUTH_CODE_TTL_SECONDS,
  REFRESH_TOKEN_PREFIX,
  isOurResource,
  parseScopeParam,
} from './config'

const AUTH_CODE_PREFIX = 'nw_mcpac_'
const newSecret = (prefix: string) => `${prefix}${randomBytes(32).toString('hex')}`

/** PKCE S256 check (RFC 7636). */
export function verifyPkce(verifier: string, challenge: string): boolean {
  return createHash('sha256').update(verifier).digest('base64url') === challenge
}

// ── authorization codes ──

export async function createAuthorizationCode(input: {
  clientId: number
  userId: number
  redirectUri: string
  codeChallenge: string
  resource: string | null
  scopes: McpScope[]
  companyIds: number[] | null
  grantDays: number
}): Promise<string> {
  const code = newSecret(AUTH_CODE_PREFIX)
  await db.insert(mcpOauthCodes).values({
    codeHash: sha256(code),
    clientId: input.clientId,
    userId: input.userId,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    resource: input.resource,
    scopes: input.scopes,
    companyIds: input.companyIds,
    grantDays: input.grantDays,
    expiresAt: new Date(Date.now() + AUTH_CODE_TTL_SECONDS * 1000),
  })
  return code
}

// ── helpers ──

async function assertAccountEligible(userId: number) {
  const [user] = await db
    .select({ isAgency: users.isAgency, mcpEnabled: mcpAccountAccess.enabled, isDeleted: users.isDeleted })
    .from(users)
    .leftJoin(mcpAccountAccess, eq(mcpAccountAccess.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1)
  const gate = user ? accountGateError(user) : 'Account not found.'
  if (gate) throw new OAuthError('invalid_grant', gate)
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0]

async function issueTokens(tx: Tx, keyId: number, clientId: number, scopes: McpScope[], grantExpiresAt: Date | null) {
  const accessToken = newSecret(ACCESS_TOKEN_PREFIX)
  const refreshToken = newSecret(REFRESH_TOKEN_PREFIX)
  const accessExpires = new Date(Date.now() + ACCESS_TOKEN_TTL_SECONDS * 1000)
  // Refresh tokens live as long as the connection the user approved.
  const refreshExpires = grantExpiresAt ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)

  await tx.insert(mcpOauthTokens).values([
    { tokenHash: sha256(accessToken), kind: 'access', keyId, clientId, scopes, expiresAt: accessExpires },
    { tokenHash: sha256(refreshToken), kind: 'refresh', keyId, clientId, scopes, expiresAt: refreshExpires },
  ])

  return {
    access_token: accessToken,
    token_type: 'Bearer',
    expires_in: ACCESS_TOKEN_TTL_SECONDS,
    refresh_token: refreshToken,
    scope: scopes.join(' '),
  }
}

/** Cut off a connection entirely: the connection row and every token issued for it. */
export async function revokeConnection(keyId: number) {
  const now = new Date()
  await db.update(mcpApiKeys).set({ isActive: false, revokedAt: now }).where(and(eq(mcpApiKeys.id, keyId), isNull(mcpApiKeys.revokedAt)))
  await db.update(mcpOauthTokens).set({ revokedAt: now }).where(and(eq(mcpOauthTokens.keyId, keyId), isNull(mcpOauthTokens.revokedAt)))
}

// ── grant_type=authorization_code ──

export async function exchangeAuthorizationCode(client: OAuthClient, form: URLSearchParams) {
  const code = form.get('code') ?? ''
  const verifier = form.get('code_verifier') ?? ''
  if (!code) throw new OAuthError('invalid_request', 'code is required')
  if (!isValidCodeVerifier(verifier)) throw new OAuthError('invalid_request', 'A valid code_verifier is required')

  // Consume atomically so a code can only ever be exchanged once.
  const [row] = await db
    .update(mcpOauthCodes)
    .set({ usedAt: new Date() })
    .where(and(eq(mcpOauthCodes.codeHash, sha256(code)), isNull(mcpOauthCodes.usedAt), gt(mcpOauthCodes.expiresAt, sql`now()`)))
    .returning()
  if (!row) throw new OAuthError('invalid_grant', 'The authorization code is invalid, expired or already used')

  if (row.clientId !== client.id) throw new OAuthError('invalid_grant', 'The authorization code was issued to another client')
  const redirectUri = form.get('redirect_uri')
  if (redirectUri && redirectUri !== row.redirectUri) throw new OAuthError('invalid_grant', 'redirect_uri does not match')
  if (!verifyPkce(verifier, row.codeChallenge)) throw new OAuthError('invalid_grant', 'PKCE verification failed')
  const resource = form.get('resource')
  if (resource && !isOurResource(resource)) throw new OAuthError('invalid_target', 'Unknown resource')

  await assertAccountEligible(row.userId)

  const scopes = normalizeScopes(row.scopes)
  const expiresAt = new Date(Date.now() + row.grantDays * 24 * 60 * 60 * 1000)

  // Re-authorizing an app replaces its earlier connection for this account.
  const previous = await db
    .select({ id: mcpApiKeys.id })
    .from(mcpApiKeys)
    .where(and(eq(mcpApiKeys.userId, row.userId), eq(mcpApiKeys.oauthClientId, client.id), eq(mcpApiKeys.isActive, true)))
  for (const p of previous) await revokeConnection(p.id)

  return db.transaction(async (tx) => {
    const [key] = await tx
      .insert(mcpApiKeys)
      .values({
        uuid: uuidv4(),
        userId: row.userId,
        name: client.clientName.slice(0, 100),
        // Never usable as an API key: a hash of a random value nobody holds.
        keyHash: sha256(randomBytes(32).toString('hex')),
        keyPrefix: 'oauth',
        scopes,
        companyIds: row.companyIds ?? null,
        expiresAt,
        oauthClientId: client.id,
      })
      .returning()
    return issueTokens(tx, key.id, client.id, scopes, expiresAt)
  })
}

// ── grant_type=refresh_token ──

export async function refreshAccessToken(client: OAuthClient, form: URLSearchParams) {
  const raw = form.get('refresh_token') ?? ''
  if (!raw.startsWith(REFRESH_TOKEN_PREFIX)) throw new OAuthError('invalid_grant', 'Invalid refresh token')

  const token = await db.query.mcpOauthTokens.findFirst({
    where: and(eq(mcpOauthTokens.tokenHash, sha256(raw)), eq(mcpOauthTokens.kind, 'refresh')),
  })
  if (!token || token.clientId !== client.id) throw new OAuthError('invalid_grant', 'Invalid refresh token')

  // A rotated (already used) refresh token being presented again means it may
  // have leaked: end the whole connection (OAuth 2.1 refresh token rotation).
  if (token.revokedAt) {
    await revokeConnection(token.keyId)
    throw new OAuthError('invalid_grant', 'This refresh token has already been used; the connection was ended for safety')
  }
  if (token.expiresAt.getTime() <= Date.now()) throw new OAuthError('invalid_grant', 'The refresh token has expired')

  const key = await db.query.mcpApiKeys.findFirst({ where: eq(mcpApiKeys.id, token.keyId) })
  if (!key || !key.isActive || key.revokedAt || (key.expiresAt && key.expiresAt.getTime() <= Date.now())) {
    throw new OAuthError('invalid_grant', 'This connection has been disconnected or has expired')
  }
  await assertAccountEligible(key.userId)

  let scopes = normalizeScopes(token.scopes).filter((s) => key.scopes.includes(s))
  const requested = form.get('scope')
  if (requested) {
    const narrowed = parseScopeParam(requested)
    if (narrowed.length === 0 || narrowed.some((s) => !scopes.includes(s))) {
      throw new OAuthError('invalid_scope', 'Requested scope exceeds what was granted')
    }
    scopes = narrowed
  }

  return db.transaction(async (tx) => {
    const [rotated] = await tx
      .update(mcpOauthTokens)
      .set({ revokedAt: new Date() })
      .where(and(eq(mcpOauthTokens.id, token.id), isNull(mcpOauthTokens.revokedAt)))
      .returning({ id: mcpOauthTokens.id })
    if (!rotated) throw new OAuthError('invalid_grant', 'This refresh token has already been used')
    return issueTokens(tx, key.id, client.id, scopes, key.expiresAt)
  })
}

// ── revocation (RFC 7009) ──

/** Revoke a token presented by its client. Revoking a refresh token ends the connection. Unknown tokens are ignored. */
export async function revokeToken(client: OAuthClient, raw: string) {
  if (!raw) return
  const token = await db.query.mcpOauthTokens.findFirst({ where: eq(mcpOauthTokens.tokenHash, sha256(raw)) })
  if (!token || token.clientId !== client.id) return
  if (token.kind === 'refresh') await revokeConnection(token.keyId)
  else await db.update(mcpOauthTokens).set({ revokedAt: new Date() }).where(eq(mcpOauthTokens.id, token.id))
}

// ── resource server side ──

/** Look up a live access token. Returns the connection (key) id and the token's scopes. */
export async function verifyAccessToken(raw: string): Promise<{ keyId: number; scopes: McpScope[] } | null> {
  if (!raw.startsWith(ACCESS_TOKEN_PREFIX)) return null
  const token = await db.query.mcpOauthTokens.findFirst({
    where: and(eq(mcpOauthTokens.tokenHash, sha256(raw)), eq(mcpOauthTokens.kind, 'access'), isNull(mcpOauthTokens.revokedAt)),
  })
  if (!token || token.expiresAt.getTime() <= Date.now()) return null
  return { keyId: token.keyId, scopes: normalizeScopes(token.scopes) }
}
