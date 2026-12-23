import { test, expect } from 'bun:test'
import { MCP_TOOLS } from './tools'
import { handleMcpMessage } from './server'
import { ALL_MCP_SCOPES } from './scopes'

test('every tool has a name, description, a known scope and a JSON schema', async () => {
  const names = new Set<string>()
  for (const t of MCP_TOOLS) {
    expect(names.has(t.name)).toBe(false)
    names.add(t.name)
    expect(t.description.length).toBeGreaterThan(10)
    expect(ALL_MCP_SCOPES).toContain(t.scope)
  }
  expect(MCP_TOOLS.length).toBeGreaterThan(20)
})

test('tools/list builds an object input schema for each tool', async () => {
  const ctx: any = { userId: 1, userEmail: 'a@b.c', userName: 'A', keyId: 1, keyUuid: 'k', scopes: ALL_MCP_SCOPES, companyIds: null, audit: {} }
  const res: any = await handleMcpMessage({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, ctx)
  expect(res.result.tools.length).toBe(MCP_TOOLS.length)
  for (const t of res.result.tools) expect(t.inputSchema.type).toBe('object')
})

test('tool descriptions report statistics without describing how they are calculated', () => {
  // e.g. which credit balance is spent first, or what makes up a count
  const methodHints = [/credits first/i, /then account credits/i, /used before/i, /skipped\s*=/i]
  for (const t of MCP_TOOLS) {
    for (const hint of methodHints) expect(t.description).not.toMatch(hint)
  }
})

test('analytics tools need analytics:read and cap brand analytics at 12 releases', async () => {
  const { findTool } = await import('./tools')
  const single = findTool('get_press_release_analytics')!
  const brand = findTool('get_brand_analytics')!
  expect(single.scope).toBe('analytics:read')
  expect(brand.scope).toBe('analytics:read')
  expect(single.readOnly).toBe(true)
  expect(brand.readOnly).toBe(true)
  const uuids = (n: number) => Array.from({ length: n }, (_, i) => `00000000-0000-0000-0000-${String(i).padStart(12, '0')}`)
  const b = '11111111-1111-1111-1111-111111111111'
  expect(brand.input.safeParse({ brand_uuid: b, release_uuids: uuids(12) }).success).toBe(true)
  expect(brand.input.safeParse({ brand_uuid: b, release_uuids: uuids(13) }).success).toBe(false)
  expect(brand.input.safeParse({ brand_uuid: b, limit: 13 }).success).toBe(false)
  expect(brand.input.safeParse({ brand_uuid: b, released_after: '2026-01-01' }).success).toBe(true)
})

test('every key and connection gets analytics:read on top of its own scopes', async () => {
  const { withBaselineScopes } = await import('./scopes')
  expect(withBaselineScopes([])).toEqual(['analytics:read'])
  expect(withBaselineScopes(['releases:read'])).toEqual(['releases:read', 'analytics:read'])
  expect(withBaselineScopes(['analytics:read'])).toEqual(['analytics:read'])
})

test('analytics are withheld until the press release date is 48 hours old', async () => {
  const { notAvailable, STATS_MIN_AGE_MS } = await import('./tools/reports')
  const now = Date.parse('2026-12-21T12:00:00Z')
  const at = (msAgo: number) => new Date(now - msAgo)
  expect(notAvailable({ status: 'sent', releasedAt: at(STATS_MIN_AGE_MS - 60_000) }, now)).toMatch(/48 hours/)
  expect(notAvailable({ status: 'sent', releasedAt: at(24 * 3600_000) }, now)).toMatch(/48 hours/)
  expect(notAvailable({ status: 'sent', releasedAt: null }, now)).not.toBeNull()
  expect(notAvailable({ status: 'review', releasedAt: at(10 * 24 * 3600_000) }, now)).not.toBeNull()
  expect(notAvailable({ status: 'sent', releasedAt: at(STATS_MIN_AGE_MS) }, now)).toBeNull()
  expect(notAvailable({ status: 'sent', releasedAt: at(30 * 24 * 3600_000) }, now)).toBeNull()
})
