-- MCP (Model Context Protocol) access for agency accounts.
--
-- 1. mcp_account_access: admin-granted switch, one row per account. No row (or
--    enabled = FALSE) means no MCP access; the MCP endpoint additionally
--    requires users.is_agency = TRUE. Kept out of the users table on purpose.
-- 2. mcp_api_keys: account-level API keys (nw_mcp_...) with scopes, an optional
--    brand allow-list (company_ids), expiry and revocation. Only a SHA-256 hash
--    of the key is stored.
-- 3. mcp_audit_log: one row per tool call (tool, key, brand, ok, short detail).
--
-- Additive only: creates three tables and their indexes; changes no existing
-- table; drops nothing.
-- Safe to re-run.
--
-- Run with: psql <fraction connection> -f apps/dashboard/drizzle/manual/2026-12-07-mcp-access.sql

CREATE TABLE IF NOT EXISTS mcp_account_access (
  user_id    integer   PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  enabled    boolean   NOT NULL DEFAULT false,
  enabled_at timestamp,
  enabled_by integer,
  updated_at timestamp NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_api_keys (
  id           serial PRIMARY KEY,
  uuid         varchar(36)  NOT NULL UNIQUE,
  user_id      integer      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  name         varchar(100) NOT NULL,
  key_hash     varchar(128) NOT NULL,
  key_prefix   varchar(16)  NOT NULL,
  scopes       text[]       NOT NULL DEFAULT '{}',
  company_ids  integer[],                      -- NULL = all brands the account owns
  is_active    boolean      NOT NULL DEFAULT true,
  last_used_at timestamp,
  expires_at   timestamp,
  revoked_at   timestamp,
  created_at   timestamp    NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mcp_api_keys_prefix ON mcp_api_keys (key_prefix);
CREATE INDEX IF NOT EXISTS idx_mcp_api_keys_user   ON mcp_api_keys (user_id);

CREATE TABLE IF NOT EXISTS mcp_audit_log (
  id         serial PRIMARY KEY,
  user_id    integer     NOT NULL,
  key_id     integer,
  company_id integer,
  tool       varchar(64) NOT NULL,
  ok         boolean     NOT NULL,
  detail     text,
  created_at timestamp   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mcp_audit_log_user ON mcp_audit_log (user_id, created_at);
