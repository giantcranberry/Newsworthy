// MCP (Model Context Protocol) access for agency accounts.
// Migrations: apps/dashboard/drizzle/manual/2026-12-07-mcp-access.sql
//             apps/dashboard/drizzle/manual/2026-12-18-mcp-oauth.sql (OAuth sign-in)
//
// Access is layered, and every layer is re-checked on each request:
//   1. mcp_account_access.enabled — switched on by a platform admin (never by the user)
//   2. users.is_agency            — the account must have agency features turned on
//   3. mcp_api_keys               — account-level keys with scopes, an optional brand
//                                   allow-list, an expiry, and instant revocation
//
// The admin switch lives in its own table (not a users column) so the users
// table, which every login reads, is untouched by this feature.

import { pgTable, serial, varchar, text, boolean, timestamp, integer, index, jsonb } from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { users } from './users'

export const mcpAccountAccess = pgTable('mcp_account_access', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  enabledAt: timestamp('enabled_at'),
  enabledBy: integer('enabled_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
  // Access requests from the dashboard (Advanced AI Tools → Request MCP Access).
  requestedAt: timestamp('requested_at'),
  requestNote: text('request_note'),
  declinedAt: timestamp('declined_at'),
})

// MCP clients that connect with OAuth instead of an API key: registered
// dynamically (RFC 7591, registration_type 'dcr') or resolved from a Client ID
// Metadata Document whose URL is the client_id ('cimd').
export const mcpOauthClients = pgTable('mcp_oauth_clients', {
  id: serial('id').primaryKey(),
  clientId: varchar('client_id', { length: 255 }).unique().notNull(),
  clientSecretHash: varchar('client_secret_hash', { length: 64 }),
  clientName: varchar('client_name', { length: 200 }).notNull(),
  clientUri: varchar('client_uri', { length: 500 }),
  logoUri: varchar('logo_uri', { length: 500 }),
  redirectUris: text('redirect_uris').array().notNull(),
  tokenEndpointAuthMethod: varchar('token_endpoint_auth_method', { length: 32 }).notNull().default('none'),
  registrationType: varchar('registration_type', { length: 10 }).notNull(),
  metadata: jsonb('metadata'),
  isActive: boolean('is_active').notNull().default(true),
  fetchedAt: timestamp('fetched_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

export const mcpApiKeys = pgTable('mcp_api_keys', {
  id: serial('id').primaryKey(),
  uuid: varchar('uuid', { length: 36 }).unique().notNull(),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: varchar('name', { length: 100 }).notNull(),
  keyHash: varchar('key_hash', { length: 128 }).notNull(),
  keyPrefix: varchar('key_prefix', { length: 16 }).notNull(),
  // Granted scopes (see lib/mcp/scopes.ts). Tools outside these are refused.
  scopes: text('scopes').array().notNull().default([]),
  // NULL = every brand the account owns (including ones created later via MCP).
  // Otherwise only these company ids are reachable with this key.
  companyIds: integer('company_ids').array(),
  isActive: boolean('is_active').notNull().default(true),
  lastUsedAt: timestamp('last_used_at'),
  expiresAt: timestamp('expires_at'),
  revokedAt: timestamp('revoked_at'),
  // Set when this row is an OAuth connection rather than an API key.
  oauthClientId: integer('oauth_client_id').references(() => mcpOauthClients.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_mcp_api_keys_prefix').on(table.keyPrefix),
  index('idx_mcp_api_keys_user').on(table.userId),
  index('idx_mcp_api_keys_oauth_client').on(table.userId, table.oauthClientId),
])

// Single-use authorization codes. They carry what the user approved on the
// consent screen until the client exchanges them for tokens.
export const mcpOauthCodes = pgTable('mcp_oauth_codes', {
  id: serial('id').primaryKey(),
  codeHash: varchar('code_hash', { length: 64 }).unique().notNull(),
  clientId: integer('client_id').notNull().references(() => mcpOauthClients.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  redirectUri: text('redirect_uri').notNull(),
  codeChallenge: varchar('code_challenge', { length: 128 }).notNull(),
  resource: varchar('resource', { length: 500 }),
  scopes: text('scopes').array().notNull(),
  companyIds: integer('company_ids').array(),
  grantDays: integer('grant_days').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
})

// Access and refresh tokens for an OAuth connection (key_id). Hashes only.
export const mcpOauthTokens = pgTable('mcp_oauth_tokens', {
  id: serial('id').primaryKey(),
  tokenHash: varchar('token_hash', { length: 64 }).unique().notNull(),
  kind: varchar('kind', { length: 8 }).notNull(),
  keyId: integer('key_id').notNull().references(() => mcpApiKeys.id, { onDelete: 'cascade' }),
  clientId: integer('client_id').notNull().references(() => mcpOauthClients.id, { onDelete: 'cascade' }),
  scopes: text('scopes').array().notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  revokedAt: timestamp('revoked_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_mcp_oauth_tokens_key').on(table.keyId),
])

export const mcpAuditLog = pgTable('mcp_audit_log', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').notNull(),
  keyId: integer('key_id'),
  companyId: integer('company_id'),
  tool: varchar('tool', { length: 64 }).notNull(),
  ok: boolean('ok').notNull(),
  detail: text('detail'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_mcp_audit_log_user').on(table.userId, table.createdAt),
])

export const mcpApiKeysRelations = relations(mcpApiKeys, ({ one }) => ({
  user: one(users, {
    fields: [mcpApiKeys.userId],
    references: [users.id],
  }),
}))
