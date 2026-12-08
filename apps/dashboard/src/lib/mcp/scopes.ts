// Scopes an MCP API key can be granted. Each tool requires exactly one scope;
// a key can only call tools whose scope it holds. Keep keys least-privilege:
// an agent that only drafts copy shouldn't be able to submit to the queue.

export const MCP_SCOPES = {
  'brands:read': 'View brands, contacts, images, share list and credit balances',
  'brands:write': 'Create and edit brand profiles, newsroom settings and PR contacts',
  'assets:write': 'Upload brand logos and news/social images, edit or remove them',
  'sharelist:write': 'Upload, edit and remove Share List members (welcome emails are sent to new members)',
  'releases:read': 'View press releases and their readiness',
  'releases:write': 'Create and edit press release drafts and attach their images',
  'releases:submit': 'Submit press releases to the editorial queue (consumes a PR credit)',
} as const

export type McpScope = keyof typeof MCP_SCOPES

export const ALL_MCP_SCOPES = Object.keys(MCP_SCOPES) as McpScope[]

export function isMcpScope(value: unknown): value is McpScope {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(MCP_SCOPES, value)
}

/** Keep only valid, de-duplicated scopes. */
export function normalizeScopes(input: unknown): McpScope[] {
  if (!Array.isArray(input)) return []
  return [...new Set(input.filter(isMcpScope))]
}

export function hasScope(granted: readonly string[], required: McpScope): boolean {
  return granted.includes(required)
}
