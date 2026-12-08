// MCP (Model Context Protocol) access for agency accounts.
// Migration: apps/dashboard/drizzle/manual/2026-12-07-mcp-access.sql
//
// Access is layered, and every layer is re-checked on each request:
//   1. mcp_account_access.enabled — switched on by a platform admin (never by the user)
//   2. users.is_agency            — the account must have agency features turned on
//   3. mcp_api_keys               — account-level keys with scopes, an optional brand
//                                   allow-list, an expiry, and instant revocation
//
// The admin switch lives in its own table (not a users column) so the users
// table, which every login reads, is untouched by this feature.

import { pgTable, serial, varchar, text, boolean, timestamp, integer, index } from 'drizzle-orm/pg-core'
import { relations } from 'drizzle-orm'
import { users } from './users'

export const mcpAccountAccess = pgTable('mcp_account_access', {
  userId: integer('user_id').primaryKey().references(() => users.id, { onDelete: 'cascade' }),
  enabled: boolean('enabled').notNull().default(false),
  enabledAt: timestamp('enabled_at'),
  enabledBy: integer('enabled_by'),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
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
  createdAt: timestamp('created_at').defaultNow().notNull(),
}, (table) => [
  index('idx_mcp_api_keys_prefix').on(table.keyPrefix),
  index('idx_mcp_api_keys_user').on(table.userId),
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
