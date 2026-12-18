import type { McpScope } from '../scopes'
import { getClient, matchesRegisteredRedirect, type OAuthClient } from './clients'
import { DEFAULT_OAUTH_SCOPES, isOurResource, parseScopeParam } from './config'

export interface AuthorizeParams {
  response_type?: string
  client_id?: string
  redirect_uri?: string
  state?: string
  code_challenge?: string
  code_challenge_method?: string
  scope?: string
  resource?: string
}

export type AuthorizeCheck =
  /** Can't safely redirect back (unknown client or redirect URI): show an error page. */
  | { kind: 'fatal'; message: string }
  /** The client is known and the redirect URI is registered: report the error to the client. */
  | { kind: 'redirect_error'; redirectUri: string; error: string; description: string; state?: string }
  | {
      kind: 'ok'
      client: OAuthClient
      redirectUri: string
      state?: string
      codeChallenge: string
      resource: string | null
      /** Scopes the client asked for (or the defaults), pre-selected on the consent screen. */
      requestedScopes: McpScope[]
    }

export const isValidCodeChallenge = (c: string) => /^[A-Za-z0-9_-]{43,128}$/.test(c)
export const isValidCodeVerifier = (v: string) => /^[A-Za-z0-9._~-]{43,128}$/.test(v)

/** Validate an authorization request (RFC 6749 §4.1.1 with OAuth 2.1 / PKCE rules). */
export async function checkAuthorizeRequest(p: AuthorizeParams): Promise<AuthorizeCheck> {
  if (!p.client_id) return { kind: 'fatal', message: 'The request is missing client_id.' }

  let client: OAuthClient | null
  try {
    client = await getClient(p.client_id)
  } catch (err) {
    return { kind: 'fatal', message: `This app could not be verified: ${(err as Error).message}` }
  }
  if (!client) return { kind: 'fatal', message: 'This app is not registered with Newsworthy.' }

  let redirectUri = p.redirect_uri
  if (!redirectUri) {
    if (client.redirectUris.length !== 1) return { kind: 'fatal', message: 'The request is missing redirect_uri.' }
    redirectUri = client.redirectUris[0]
  } else if (!matchesRegisteredRedirect(client.redirectUris, redirectUri)) {
    return { kind: 'fatal', message: 'The redirect address in this request is not registered for this app.' }
  }

  const fail = (error: string, description: string): AuthorizeCheck => ({
    kind: 'redirect_error',
    redirectUri: redirectUri!,
    error,
    description,
    state: p.state,
  })

  if (p.response_type !== 'code') return fail('unsupported_response_type', 'Only response_type=code is supported')
  if (!p.code_challenge || !isValidCodeChallenge(p.code_challenge)) {
    return fail('invalid_request', 'A PKCE code_challenge is required')
  }
  if (p.code_challenge_method !== 'S256') return fail('invalid_request', 'code_challenge_method must be S256')
  if (p.resource && !isOurResource(p.resource)) return fail('invalid_target', 'Unknown resource')

  const requested = parseScopeParam(p.scope)
  return {
    kind: 'ok',
    client,
    redirectUri,
    state: p.state,
    codeChallenge: p.code_challenge,
    resource: p.resource || null,
    requestedScopes: requested.length ? requested : DEFAULT_OAUTH_SCOPES,
  }
}

/** Build the redirect back to the client, with either a code or an error. */
export function clientRedirect(redirectUri: string, params: Record<string, string | undefined>): string {
  const url = new URL(redirectUri)
  for (const [k, v] of Object.entries(params)) if (v !== undefined) url.searchParams.set(k, v)
  return url.toString()
}
