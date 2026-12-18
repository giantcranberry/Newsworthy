// Limits enforced by the MCP endpoint and the key-management API. Kept here so
// the routes and the documentation on /settings/mcp read the same values.

/** POST /api/mcp */
export const MCP_MAX_BODY_BYTES = 16 * 1024 * 1024
export const MCP_MAX_BATCH = 20
export const MCP_IP_LIMIT_PER_MIN = 120
export const MCP_KEY_LIMIT_PER_MIN = 120

/** /api/mcp/keys */
export const MCP_MAX_ACTIVE_KEYS = 10
export const MCP_DEFAULT_EXPIRY_DAYS = 90
export const MCP_MAX_EXPIRY_DAYS = 365
