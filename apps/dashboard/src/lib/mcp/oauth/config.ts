import { getAppBaseUrl } from '@/lib/email'
import { ALL_MCP_SCOPES, type McpScope } from '../scopes'

// OAuth 2.1 for the MCP server, following the MCP authorization spec: the
// dashboard is both the protected resource (/api/mcp) and its authorization
// server. Clients discover it from the 401 WWW-Authenticate header via
// Protected Resource Metadata (RFC 9728) and Authorization Server Metadata
// (RFC 8414), register by DCR (RFC 7591) or a Client ID Metadata Document,
// and use the authorization code flow with PKCE (S256 only).

export const ACCESS_TOKEN_PREFIX = 'nw_mcpat_'
export const REFRESH_TOKEN_PREFIX = 'nw_mcprt_'

export const ACCESS_TOKEN_TTL_SECONDS = 60 * 60 // 1 hour
export const AUTH_CODE_TTL_SECONDS = 5 * 60
export const CIMD_REFRESH_SECONDS = 24 * 60 * 60 // re-read a client's metadata document daily

/** Connected apps an account can have at once (separate from the API key limit). */
export const MAX_ACTIVE_OAUTH_CONNECTIONS = 20
/** Expiry choices offered on the consent screen, in days. */
export const OAUTH_GRANT_DAY_OPTIONS = [30, 90, 180, 365] as const
export const DEFAULT_OAUTH_GRANT_DAYS = 90

/** What a client gets when it asks for no particular scope: everything except submitting. */
export const DEFAULT_OAUTH_SCOPES: McpScope[] = ALL_MCP_SCOPES.filter((s) => s !== 'releases:submit')

export const issuer = () => getAppBaseUrl()
export const mcpResourceUrl = () => `${issuer()}/api/mcp`
export const protectedResourceMetadataUrl = () => `${issuer()}/.well-known/oauth-protected-resource/api/mcp`

export const endpoints = () => ({
  authorization: `${issuer()}/oauth/authorize`,
  token: `${issuer()}/api/mcp/oauth/token`,
  registration: `${issuer()}/api/mcp/oauth/register`,
  revocation: `${issuer()}/api/mcp/oauth/revoke`,
})

/** RFC 9728 Protected Resource Metadata for /api/mcp. */
export function protectedResourceMetadata() {
  return {
    resource: mcpResourceUrl(),
    authorization_servers: [issuer()],
    scopes_supported: ALL_MCP_SCOPES,
    bearer_methods_supported: ['header'],
    resource_name: 'Newsworthy MCP',
    resource_documentation: `${issuer()}/settings/mcp`,
  }
}

/** RFC 8414 Authorization Server Metadata. */
export function authorizationServerMetadata() {
  const e = endpoints()
  return {
    issuer: issuer(),
    authorization_endpoint: e.authorization,
    token_endpoint: e.token,
    registration_endpoint: e.registration,
    revocation_endpoint: e.revocation,
    scopes_supported: ALL_MCP_SCOPES,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
    revocation_endpoint_auth_methods_supported: ['none', 'client_secret_basic', 'client_secret_post'],
    code_challenge_methods_supported: ['S256'],
    client_id_metadata_document_supported: true,
    // Every authorization response (codes and errors) carries iss (RFC 9207).
    authorization_response_iss_parameter_supported: true,
    service_documentation: `${issuer()}/settings/mcp`,
  }
}

/** Whether a requested RFC 8707 resource names this MCP server (trailing slash ignored). */
export function isOurResource(resource: string): boolean {
  const norm = (u: string) => u.replace(/\/+$/, '')
  return norm(resource) === norm(mcpResourceUrl())
}

/** Parse a space-separated scope string into known MCP scopes (unknown ones are dropped). */
export function parseScopeParam(scope: string | null | undefined): McpScope[] {
  if (!scope?.trim()) return []
  const known = new Set<string>(ALL_MCP_SCOPES)
  return [...new Set(scope.split(/\s+/).filter((s) => known.has(s)))] as McpScope[]
}
