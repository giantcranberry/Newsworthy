'use server'

import { and, count, eq, isNotNull, ne } from 'drizzle-orm'
import { db } from '@/db'
import { mcpAccountAccess, mcpApiKeys, users } from '@/db/schema'
import { getEffectiveSession } from '@/lib/auth'
import { accountGateError } from '@/lib/mcp/auth'
import { normalizeScopes } from '@/lib/mcp/scopes'
import { getCompanyAccess, hasMinRole } from '@/lib/team-auth'
import { checkAuthorizeRequest, clientRedirect, type AuthorizeParams } from '@/lib/mcp/oauth/authorize'
import { MAX_ACTIVE_OAUTH_CONNECTIONS, OAUTH_GRANT_DAY_OPTIONS, issuer } from '@/lib/mcp/oauth/config'
import { createAuthorizationCode } from '@/lib/mcp/oauth/tokens'

export type ConsentResult = { redirectTo: string } | { error: string }

export interface ConsentDecision {
  /** The original authorization request, re-validated here (never trusted from the form). */
  request: AuthorizeParams
  scopes: string[]
  /** null = every brand in the account. */
  brandUuids: string[] | null
  grantDays: number
}

/** Shared re-validation: the request, the signed-in user, and their MCP eligibility. */
async function recheck(request: AuthorizeParams) {
  const check = await checkAuthorizeRequest(request)
  if (check.kind === 'fatal') return { error: check.message } as const
  if (check.kind === 'redirect_error') {
    return {
      redirectTo: clientRedirect(check.redirectUri, {
        error: check.error,
        error_description: check.description,
        state: check.state,
        iss: issuer(),
      }),
    } as const
  }
  const session = await getEffectiveSession()
  if (!session?.user?.id) return { error: 'Your session has ended. Sign in again and retry.' } as const
  return { check, userId: parseInt(session.user.id) } as const
}

export async function denyConsent(request: AuthorizeParams): Promise<ConsentResult> {
  const r = await recheck(request)
  if ('error' in r || 'redirectTo' in r) return r as ConsentResult
  return {
    redirectTo: clientRedirect(r.check.redirectUri, {
      error: 'access_denied',
      error_description: 'The user declined access',
      state: r.check.state,
      iss: issuer(),
    }),
  }
}

export async function approveConsent(decision: ConsentDecision): Promise<ConsentResult> {
  const r = await recheck(decision.request)
  if ('error' in r || 'redirectTo' in r) return r as ConsentResult
  const { check, userId } = r

  const [user] = await db
    .select({ isAgency: users.isAgency, mcpEnabled: mcpAccountAccess.enabled, isDeleted: users.isDeleted })
    .from(users)
    .leftJoin(mcpAccountAccess, eq(mcpAccountAccess.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1)
  const gate = user ? accountGateError(user) : 'Account not found.'
  if (gate) return { error: gate }

  const scopes = normalizeScopes(decision.scopes)
  if (scopes.length === 0) return { error: 'Choose at least one permission.' }

  if (!(OAUTH_GRANT_DAY_OPTIONS as readonly number[]).includes(decision.grantDays)) {
    return { error: 'Choose how long the connection should last.' }
  }

  let companyIds: number[] | null = null
  if (decision.brandUuids !== null) {
    if (decision.brandUuids.length === 0) return { error: 'Choose at least one brand, or allow all brands.' }
    const ids: number[] = []
    for (const uuid of decision.brandUuids) {
      const access = await getCompanyAccess(uuid, userId, false)
      if (!access || access.company.isDeleted === true || !hasMinRole(access.role, 'brand_admin')) {
        return { error: 'You do not have enough access to one of the selected brands.' }
      }
      ids.push(access.company.id)
    }
    companyIds = [...new Set(ids)]
  }

  // Count other apps' connections; re-authorizing this app replaces its own.
  const [{ value: active }] = await db
    .select({ value: count() })
    .from(mcpApiKeys)
    .where(
      and(
        eq(mcpApiKeys.userId, userId),
        eq(mcpApiKeys.isActive, true),
        isNotNull(mcpApiKeys.oauthClientId),
        ne(mcpApiKeys.oauthClientId, check.client.id),
      ),
    )
  if (active >= MAX_ACTIVE_OAUTH_CONNECTIONS) {
    return { error: `You can have at most ${MAX_ACTIVE_OAUTH_CONNECTIONS} connected apps. Disconnect one in MCP Access first.` }
  }

  const code = await createAuthorizationCode({
    clientId: check.client.id,
    userId,
    redirectUri: check.redirectUri,
    codeChallenge: check.codeChallenge,
    resource: check.resource,
    scopes,
    companyIds,
    grantDays: decision.grantDays,
  })

  return { redirectTo: clientRedirect(check.redirectUri, { code, state: check.state, iss: issuer() }) }
}
