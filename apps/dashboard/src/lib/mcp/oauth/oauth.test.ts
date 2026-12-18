import { describe, expect, test } from 'bun:test'
import { createHash } from 'crypto'
import { isAllowedRedirectUri, isMetadataDocumentClientId, matchesRegisteredRedirect, redirectHost } from './clients'
import { isValidCodeChallenge, isValidCodeVerifier, clientRedirect } from './authorize'
import {
  ACCESS_TOKEN_PREFIX,
  DEFAULT_OAUTH_SCOPES,
  authorizationServerMetadata,
  isOurResource,
  mcpResourceUrl,
  parseScopeParam,
  protectedResourceMetadata,
  protectedResourceMetadataUrl,
} from './config'
import { verifyPkce } from './tokens'
import { extractMcpKey } from '../auth'

describe('redirect URIs', () => {
  test('https anywhere, http only on loopback, private-use schemes for native apps', () => {
    expect(isAllowedRedirectUri('https://claude.ai/api/mcp/auth_callback')).toBe(true)
    expect(isAllowedRedirectUri('https://chatgpt.com/connector_platform_oauth_redirect')).toBe(true)
    expect(isAllowedRedirectUri('http://127.0.0.1:33418/callback')).toBe(true)
    expect(isAllowedRedirectUri('http://localhost:6274/oauth/callback')).toBe(true)
    expect(isAllowedRedirectUri('cursor://anysphere.cursor-retrieval/oauth/callback')).toBe(true)
    expect(isAllowedRedirectUri('http://evil.example/callback')).toBe(false)
    expect(isAllowedRedirectUri('javascript:alert(1)')).toBe(false)
    expect(isAllowedRedirectUri('data:text/html,hi')).toBe(false)
    expect(isAllowedRedirectUri('https://example.com/cb#frag')).toBe(false)
    expect(isAllowedRedirectUri('https://user:pw@example.com/cb')).toBe(false)
    expect(isAllowedRedirectUri('not a url')).toBe(false)
  })

  test('exact match, except loopback http may change port', () => {
    const reg = ['https://claude.ai/api/mcp/auth_callback', 'http://127.0.0.1:3000/cb']
    expect(matchesRegisteredRedirect(reg, 'https://claude.ai/api/mcp/auth_callback')).toBe(true)
    expect(matchesRegisteredRedirect(reg, 'https://claude.ai/api/mcp/auth_callback?x=1')).toBe(false)
    expect(matchesRegisteredRedirect(reg, 'https://claude.ai.evil.com/api/mcp/auth_callback')).toBe(false)
    expect(matchesRegisteredRedirect(reg, 'http://127.0.0.1:51234/cb')).toBe(true)
    expect(matchesRegisteredRedirect(reg, 'http://127.0.0.1:51234/other')).toBe(false)
    expect(matchesRegisteredRedirect(reg, 'http://localhost:3000/cb')).toBe(false)
  })

  test('the consent screen shows where the user will be sent', () => {
    expect(redirectHost('https://chatgpt.com/connector_platform_oauth_redirect')).toBe('chatgpt.com')
    expect(redirectHost('cursor://anysphere.cursor-retrieval/oauth/callback')).toBe('cursor://')
  })

  test('client redirects keep existing query and add the result', () => {
    const url = new URL(clientRedirect('https://app.example/cb?a=1', { code: 'c', state: 's', missing: undefined }))
    expect(url.searchParams.get('a')).toBe('1')
    expect(url.searchParams.get('code')).toBe('c')
    expect(url.searchParams.get('state')).toBe('s')
    expect(url.searchParams.has('missing')).toBe(false)
  })
})

describe('client ids', () => {
  test('an https URL with a path is a metadata document client id', () => {
    expect(isMetadataDocumentClientId('https://app.example.com/oauth/client.json')).toBe(true)
    expect(isMetadataDocumentClientId('https://app.example.com/')).toBe(false)
    expect(isMetadataDocumentClientId('http://app.example.com/client.json')).toBe(false)
    expect(isMetadataDocumentClientId('nwmcp_0123456789abcdef')).toBe(false)
  })
})

describe('PKCE', () => {
  test('S256 verifier matches its challenge', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'
    const challenge = createHash('sha256').update(verifier).digest('base64url')
    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM') // RFC 7636 appendix B
    expect(verifyPkce(verifier, challenge)).toBe(true)
    expect(verifyPkce(verifier + 'x', challenge)).toBe(false)
    expect(isValidCodeChallenge(challenge)).toBe(true)
    expect(isValidCodeVerifier(verifier)).toBe(true)
    expect(isValidCodeVerifier('short')).toBe(false)
  })
})

describe('scopes, resource and metadata', () => {
  test('unknown scopes are dropped; defaults exclude submitting', () => {
    expect(parseScopeParam('brands:read openid releases:submit brands:read')).toEqual(['brands:read', 'releases:submit'])
    expect(parseScopeParam('')).toEqual([])
    expect(DEFAULT_OAUTH_SCOPES).not.toContain('releases:submit')
  })

  test('the resource indicator must name this MCP server', () => {
    expect(isOurResource(mcpResourceUrl())).toBe(true)
    expect(isOurResource(mcpResourceUrl() + '/')).toBe(true)
    expect(isOurResource('https://other.example/api/mcp')).toBe(false)
  })

  test('discovery documents point at each other and require PKCE S256', () => {
    const pr = protectedResourceMetadata()
    const as = authorizationServerMetadata()
    expect(pr.resource).toBe(mcpResourceUrl())
    expect(pr.authorization_servers).toEqual([as.issuer])
    expect(protectedResourceMetadataUrl()).toBe(`${as.issuer}/.well-known/oauth-protected-resource/api/mcp`)
    expect(as.code_challenge_methods_supported).toEqual(['S256'])
    expect(as.grant_types_supported).toEqual(['authorization_code', 'refresh_token'])
    expect(as.registration_endpoint).toContain('/api/mcp/oauth/register')
  })
})

describe('API keys are unaffected', () => {
  test('an OAuth access token is never treated as an API key', () => {
    const req = new Request('https://x.test', { headers: { authorization: `Bearer ${ACCESS_TOKEN_PREFIX}${'a'.repeat(64)}` } })
    expect(extractMcpKey(req)).toBeNull()
  })
})

describe('client metadata documents', () => {
  test('accepts documents that support "none", even if they prefer another method', async () => {
    const { supportsPublicAuth } = await import('./clients')
    // ChatGPT's document (https://chatgpt.com/oauth/client.json), Dec 2026.
    expect(supportsPublicAuth({ token_endpoint_auth_method: 'private_key_jwt', token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'] })).toBe(true)
    expect(supportsPublicAuth({ token_endpoint_auth_method: 'none' })).toBe(true)
    expect(supportsPublicAuth({})).toBe(true)
    expect(supportsPublicAuth({ token_endpoint_auth_method: 'private_key_jwt' })).toBe(false)
    expect(supportsPublicAuth({ token_endpoint_auth_methods_supported: ['private_key_jwt'] })).toBe(false)
  })

  test('advertises RFC 9207 iss support', () => {
    expect(authorizationServerMetadata().authorization_response_iss_parameter_supported).toBe(true)
  })
})
