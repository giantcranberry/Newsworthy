// End-to-end test of MCP OAuth against a real Postgres. Opt-in, because it
// writes to the database: point it at a throwaway one, never a shared database.
//
//   podman run -d --rm --name nw-oauth-test -e POSTGRES_PASSWORD=test -e POSTGRES_DB=fraction \
//     -p 127.0.0.1:55432:5432 docker.io/library/postgres:16-alpine
//   # create minimal users / user_profiles tables, insert user 1 (is_agency) and 2 (not),
//   # apply drizzle/manual/2026-12-07-mcp-access.sql and 2026-12-18-mcp-oauth.sql,
//   # and INSERT INTO mcp_account_access (user_id, enabled) VALUES (1, true)
//   MCP_OAUTH_E2E=1 DATABASE_URL=postgres://postgres:test@127.0.0.1:55432/fraction \
//     NEXT_PUBLIC_APP_URL=http://127.0.0.1:3000 bun test src/lib/mcp/oauth/oauth.e2e.test.ts

import { describe, expect, test } from 'bun:test'
import { createHash, randomBytes } from 'crypto'
import { v4 as uuidv4 } from 'uuid'
import { db } from '@/db'
import { mcpApiKeys } from '@/db/schema'
import { eq } from 'drizzle-orm'
import { POST as register } from '@/app/api/mcp/oauth/register/route'
import { POST as token } from '@/app/api/mcp/oauth/token/route'
import { POST as revoke } from '@/app/api/mcp/oauth/revoke/route'
import { POST as mcp } from '@/app/api/mcp/route'
import { GET as prm } from '@/app/.well-known/oauth-protected-resource/api/mcp/route'
import { GET as asm } from '@/app/.well-known/oauth-authorization-server/route'
import { checkAuthorizeRequest } from '@/lib/mcp/oauth/authorize'
import { createAuthorizationCode } from '@/lib/mcp/oauth/tokens'
import { generateMcpKey, hashMcpKey, mcpKeyPrefix } from '@/lib/mcp/auth'

const REDIRECT = 'https://client.example/cb'
const verifier = randomBytes(32).toString('base64url')
const challenge = createHash('sha256').update(verifier).digest('base64url')

let ipCounter = 0
const json = (url: string, body: unknown) =>
  new Request(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${ipCounter++ % 250}` }, body: JSON.stringify(body) })
const form = (url: string, fields: Record<string, string>, headers: Record<string, string> = {}) =>
  new Request(url, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString() })
const mcpCall = (auth: string | null, method = 'tools/list') =>
  mcp(new Request('http://127.0.0.1/api/mcp', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(auth ? { authorization: auth } : {}) },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method }),
  }) as any)

async function registerPublic() {
  const res = await register(json('http://x/register', { client_name: 'Test App', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none' }))
  expect(res.status).toBe(201)
  return (await res.json()).client_id as string
}

async function authorize(clientId: string, userId = 1, scopes = ['brands:read', 'releases:read'] as any) {
  const check = await checkAuthorizeRequest({ response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256', state: 'xyz' })
  if (check.kind !== 'ok') throw new Error('authorize not ok: ' + JSON.stringify(check))
  return createAuthorizationCode({ clientId: check.client.id, userId, redirectUri: REDIRECT, codeChallenge: challenge, resource: null, scopes, companyIds: null, grantDays: 30 })
}

const exchange = (clientId: string, code: string, v = verifier) =>
  token(form('http://x/token', { grant_type: 'authorization_code', code, code_verifier: v, client_id: clientId, redirect_uri: REDIRECT }))

describe.skipIf(!process.env.MCP_OAUTH_E2E)('MCP OAuth end to end', () => {
  test('discovery documents', async () => {
    const pr = await (await prm()).json()
    const as = await (await asm()).json()
    expect(pr.authorization_servers[0]).toBe(as.issuer)
    expect(as.token_endpoint).toContain('/api/mcp/oauth/token')
  })

  test('401 from /api/mcp advertises the resource metadata', async () => {
    const res = await mcpCall(null)
    expect(res.status).toBe(401)
    expect(res.headers.get('www-authenticate')).toContain('resource_metadata="')
  })

  test('authorize request validation', async () => {
    const clientId = await registerPublic()
    const base = { response_type: 'code', client_id: clientId, redirect_uri: REDIRECT, code_challenge: challenge, code_challenge_method: 'S256' }
    expect((await checkAuthorizeRequest({ ...base, redirect_uri: 'https://evil.example/cb' })).kind).toBe('fatal')
    expect((await checkAuthorizeRequest({ ...base, client_id: 'nope' })).kind).toBe('fatal')
    const noPkce = await checkAuthorizeRequest({ ...base, code_challenge: undefined })
    expect(noPkce.kind === 'redirect_error' && noPkce.error).toBe('invalid_request')
    const plain = await checkAuthorizeRequest({ ...base, code_challenge_method: 'plain' })
    expect(plain.kind === 'redirect_error' && plain.error).toBe('invalid_request')
    const badRes = await checkAuthorizeRequest({ ...base, resource: 'https://other.example/api/mcp' })
    expect(badRes.kind === 'redirect_error' && badRes.error).toBe('invalid_target')
    const noScope = await checkAuthorizeRequest(base)
    expect(noScope.kind === 'ok' && noScope.requestedScopes).not.toContain('releases:submit')
  })

  test('code -> tokens -> MCP call, limited to the approved scopes; codes are single-use', async () => {
    const clientId = await registerPublic()
    const code = await authorize(clientId)
    const res = await exchange(clientId, code)
    expect(res.status).toBe(200)
    const t = await res.json()
    expect(t.token_type).toBe('Bearer')
    expect(t.access_token.startsWith('nw_mcpat_')).toBe(true)
    expect(t.scope).toBe('brands:read releases:read')

    const again = await exchange(clientId, code)
    expect(again.status).toBe(400)
    expect((await again.json()).error).toBe('invalid_grant')

    const list = await mcpCall(`Bearer ${t.access_token}`)
    expect(list.status).toBe(200)
    const tools = (await list.json()).result.tools.map((x: any) => x.name)
    expect(tools).toContain('list_brands')
    expect(tools).toContain('get_press_release')
    expect(tools).not.toContain('create_brand')
    expect(tools).not.toContain('submit_press_release')
  })

  test('wrong PKCE verifier and wrong client are refused', async () => {
    const clientId = await registerPublic()
    const other = await registerPublic()
    const code = await authorize(clientId)
    expect((await (await exchange(other, code)).json()).error).toBe('invalid_grant')
    const code2 = await authorize(clientId)
    expect((await (await exchange(clientId, code2, randomBytes(32).toString('base64url'))).json()).error).toBe('invalid_grant')
  })

  test('refresh rotates; reusing an old refresh token ends the connection', async () => {
    const clientId = await registerPublic()
    const t = await (await exchange(clientId, await authorize(clientId))).json()
    const r1 = await token(form('http://x/token', { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: clientId }))
    expect(r1.status).toBe(200)
    const t2 = await r1.json()
    expect(t2.refresh_token).not.toBe(t.refresh_token)
    expect((await mcpCall(`Bearer ${t2.access_token}`)).status).toBe(200)

    const reuse = await token(form('http://x/token', { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: clientId }))
    expect((await reuse.json()).error).toBe('invalid_grant')
    const after = await mcpCall(`Bearer ${t2.access_token}`)
    expect(after.status).toBe(401)
    expect(after.headers.get('www-authenticate')).toContain('error="invalid_token"')
  })

  test('narrowing scope on refresh works; widening is refused', async () => {
    const clientId = await registerPublic()
    const t = await (await exchange(clientId, await authorize(clientId))).json()
    const wide = await token(form('http://x/token', { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: clientId, scope: 'brands:read brands:write' }))
    expect((await wide.json()).error).toBe('invalid_scope')
    const narrow = await token(form('http://x/token', { grant_type: 'refresh_token', refresh_token: t.refresh_token, client_id: clientId, scope: 'brands:read' }))
    expect((await narrow.json()).scope).toBe('brands:read')
  })

  test('revoking the refresh token disconnects the app', async () => {
    const clientId = await registerPublic()
    const t = await (await exchange(clientId, await authorize(clientId))).json()
    const res = await revoke(form('http://x/revoke', { token: t.refresh_token, client_id: clientId }))
    expect(res.status).toBe(200)
    expect((await mcpCall(`Bearer ${t.access_token}`)).status).toBe(401)
  })

  test('re-authorizing an app replaces its earlier connection', async () => {
    const clientId = await registerPublic()
    const first = await (await exchange(clientId, await authorize(clientId))).json()
    const second = await (await exchange(clientId, await authorize(clientId))).json()
    expect((await mcpCall(`Bearer ${first.access_token}`)).status).toBe(401)
    expect((await mcpCall(`Bearer ${second.access_token}`)).status).toBe(200)
  })

  test('accounts without MCP access cannot get tokens', async () => {
    const clientId = await registerPublic()
    const res = await exchange(clientId, await authorize(clientId, 2))
    expect((await res.json()).error).toBe('invalid_grant')
  })

  test('confidential clients must authenticate', async () => {
    const reg = await (await register(json('http://x/register', { client_name: 'Conf', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'client_secret_basic' }))).json()
    expect(reg.client_secret).toBeTruthy()
    const code = await authorize(reg.client_id)
    const bad = await token(form('http://x/token', { grant_type: 'authorization_code', code, code_verifier: verifier, redirect_uri: REDIRECT }, { authorization: 'Basic ' + Buffer.from(`${reg.client_id}:wrong`).toString('base64') }))
    expect(bad.status).toBe(401)
    const code2 = await authorize(reg.client_id)
    const good = await token(form('http://x/token', { grant_type: 'authorization_code', code: code2, code_verifier: verifier, redirect_uri: REDIRECT }, { authorization: 'Basic ' + Buffer.from(`${reg.client_id}:${reg.client_secret}`).toString('base64') }))
    expect(good.status).toBe(200)
  })

  test('registration rejects unsafe redirect URIs', async () => {
    const res = await register(json('http://x/register', { redirect_uris: ['http://evil.example/cb'] }))
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe('invalid_redirect_uri')
  })

  test('existing API keys work exactly as before, with or without Bearer', async () => {
    const key = generateMcpKey()
    await db.insert(mcpApiKeys).values({ uuid: uuidv4(), userId: 1, name: 'k', keyHash: hashMcpKey(key), keyPrefix: mcpKeyPrefix(key), scopes: ['brands:read'], companyIds: null, expiresAt: new Date(Date.now() + 86400000) })
    const res = await mcpCall(`Bearer ${key}`)
    expect(res.status).toBe(200)
    expect((await res.json()).result.tools.map((x: any) => x.name)).toContain('list_brands')
    expect((await mcpCall(key)).status).toBe(200)
    expect((await mcpCall('Bearer nw_mcp_' + 'f'.repeat(48))).status).toBe(401)
    const row = await db.query.mcpApiKeys.findFirst({ where: eq(mcpApiKeys.keyPrefix, mcpKeyPrefix(key)) })
    expect(row?.oauthClientId).toBeNull()
  })
})
