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
  'analytics:read': 'View performance analytics for distributed press releases and brands (views, shares, pickups, AI visibility)',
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

/**
 * Granted to every key and OAuth connection on an MCP-enabled account, whatever
 * was ticked when it was created: read-only performance analytics.
 */
export const BASELINE_SCOPES: readonly McpScope[] = ['analytics:read']

export function isBaselineScope(scope: string): boolean {
  return (BASELINE_SCOPES as readonly string[]).includes(scope)
}

/** The scopes a key or connection effectively holds: its own plus the baseline. */
export function withBaselineScopes(scopes: readonly McpScope[]): McpScope[] {
  return [...new Set([...scopes, ...BASELINE_SCOPES])]
}

export function hasScope(granted: readonly string[], required: McpScope): boolean {
  return granted.includes(required)
}
