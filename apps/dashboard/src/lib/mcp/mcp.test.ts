import { describe, expect, test } from 'bun:test'
import { accountGateError, extractMcpKey, generateMcpKey, hashMcpKey, mcpKeyPrefix } from './auth'
import { normalizeScopes, hasScope } from './scopes'
import { stripActiveHtml, cleanReleaseHtml } from './html'
import { isPrivateAddress } from './images'

describe('api keys', () => {
  test('generated keys are prefixed, unique, and hash deterministically', () => {
    const a = generateMcpKey()
    const b = generateMcpKey()
    expect(a).toMatch(/^nw_mcp_[0-9a-f]{48}$/)
    expect(a).not.toBe(b)
    expect(hashMcpKey(a)).toBe(hashMcpKey(a))
    expect(hashMcpKey(a)).not.toBe(hashMcpKey(b))
    expect(mcpKeyPrefix(a)).toBe(a.slice(0, 16))
  })

  test('only well-formed bearer MCP keys are extracted', () => {
    const key = generateMcpKey()
    const req = (auth?: string) => new Request('https://x.test', { headers: auth ? { authorization: auth } : {} })
    expect(extractMcpKey(req(`Bearer ${key}`))).toBe(key)
    expect(extractMcpKey(req(`bearer ${key}`))).toBe(key)
    expect(extractMcpKey(req())).toBeNull()
    expect(extractMcpKey(req(key))).toBe(key) // bare key, as some hosted clients send it
    expect(extractMcpKey(req(`Basic ${key}`))).toBeNull()
    expect(extractMcpKey(req('Bearer nw_a2a_' + 'a'.repeat(32)))).toBeNull() // A2A keys don't work here
    expect(extractMcpKey(req('Bearer nw_mcp_short'))).toBeNull()
  })
})

describe('account gate', () => {
  const base = { mcpEnabled: true, isDeleted: false }
  test('blocks only switched-off or deleted accounts', () => {
    expect(accountGateError(base)).toBeNull()
    expect(accountGateError({ ...base, mcpEnabled: false })).toContain('turned off')
    expect(accountGateError({ ...base, isDeleted: true })).toContain('no longer active')
  })
  test('no access row means MCP is on', () => {
    expect(accountGateError({ ...base, mcpEnabled: null })).toBeNull()
  })
  test('Multi Brand Features are not part of the gate', () => {
    expect(accountGateError({ ...base, isAgency: false } as Parameters<typeof accountGateError>[0])).toBeNull()
  })
})

describe('scopes', () => {
  test('unknown scopes are dropped and duplicates removed', () => {
    expect(normalizeScopes(['brands:read', 'brands:read', 'root', 5, 'releases:submit'])).toEqual([
      'brands:read',
      'releases:submit',
    ])
    expect(normalizeScopes('brands:read')).toEqual([])
  })
  test('hasScope checks membership', () => {
    expect(hasScope(['brands:read'], 'brands:read')).toBe(true)
    expect(hasScope(['brands:read'], 'releases:submit')).toBe(false)
  })
})

describe('html cleanup', () => {
  test('removes active content but keeps formatting', () => {
    const dirty =
      '<p onclick="x()">Hi <strong>there</strong></p><script>alert(1)</script>' +
      '<a href="javascript:alert(1)">bad</a><img src=x onerror=alert(1)><iframe src="https://e.com"></iframe>'
    const clean = stripActiveHtml(dirty)
    expect(clean).not.toMatch(/script|onclick|onerror|javascript:|iframe/i)
    expect(clean).toContain('<strong>there</strong>')
  })
  test('cleanReleaseHtml applies release rules (h1 -> h2, https links)', () => {
    const out = cleanReleaseHtml('<h1>Title</h1><a href="example.com">x</a><script>1</script>')
    expect(out).toContain('<h2>Title</h2>')
    expect(out).toContain('href="https://example.com"')
    expect(out).not.toContain('script')
  })
})

describe('SSRF guard', () => {
  test('blocks private, loopback, link-local and metadata addresses', () => {
    for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.16.0.1', '172.31.255.255', '169.254.169.254', '0.0.0.0', '100.64.0.1', '::1', 'fd00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:10.1.2.3']) {
      expect(isPrivateAddress(ip)).toBe(true)
    }
  })
  test('allows public addresses', () => {
    for (const ip of ['8.8.8.8', '1.1.1.1', '172.32.0.1', '2606:4700:4700::1111']) {
      expect(isPrivateAddress(ip)).toBe(false)
    }
  })
  test('refuses non-IP input', () => {
    expect(isPrivateAddress('not-an-ip')).toBe(true)
  })
})
