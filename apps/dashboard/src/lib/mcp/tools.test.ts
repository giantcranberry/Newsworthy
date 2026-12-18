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
