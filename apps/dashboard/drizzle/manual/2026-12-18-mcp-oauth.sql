-- OAuth 2.1 sign-in for the MCP server (so ChatGPT, Claude and Grok apps can
-- connect without an API key).
--
-- 1. mcp_oauth_clients: MCP clients, registered dynamically (RFC 7591) or
--    resolved from a Client ID Metadata Document (client_id is an https URL).
--    Only a SHA-256 hash of a confidential client's secret is stored.
-- 2. mcp_api_keys.oauth_client_id: an approved OAuth connection is stored as an
--    mcp_api_keys row (scopes, brand allow-list, expiry, revocation, audit log
--    and the account gate all work unchanged). NULL = an ordinary API key.
-- 3. mcp_oauth_codes: short-lived, single-use authorization codes (PKCE S256),
--    carrying the permissions the user approved until they are exchanged.
-- 4. mcp_oauth_tokens: access and refresh tokens. Only SHA-256 hashes are stored.
--
-- Additive only: creates three tables and their indexes and adds one nullable
-- column to mcp_api_keys; changes no data; drops nothing.
-- Safe to re-run.
--
-- Run against the live Supabase database (the one production uses), e.g. psql <supabase connection> -f apps/dashboard/drizzle/manual/2026-12-18-mcp-oauth.sql

CREATE TABLE IF NOT EXISTS mcp_oauth_clients (
  id                         serial PRIMARY KEY,
  client_id                  varchar(255) NOT NULL UNIQUE,
  client_secret_hash         varchar(64),              -- NULL for public clients
  client_name                varchar(200) NOT NULL,
  client_uri                 varchar(500),
  logo_uri                   varchar(500),
  redirect_uris              text[]       NOT NULL,
  token_endpoint_auth_method varchar(32)  NOT NULL DEFAULT 'none',
  registration_type          varchar(10)  NOT NULL,   -- 'dcr' or 'cimd'
  metadata                   jsonb,
  is_active                  boolean      NOT NULL DEFAULT true,
  fetched_at                 timestamp,                -- CIMD: when the document was last read
  created_at                 timestamp    NOT NULL DEFAULT now()
);

ALTER TABLE mcp_api_keys
  ADD COLUMN IF NOT EXISTS oauth_client_id integer REFERENCES mcp_oauth_clients (id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_mcp_api_keys_oauth_client ON mcp_api_keys (user_id, oauth_client_id);

CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
  id                    serial PRIMARY KEY,
  code_hash             varchar(64)  NOT NULL UNIQUE,
  client_id             integer      NOT NULL REFERENCES mcp_oauth_clients (id) ON DELETE CASCADE,
  user_id               integer      NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  redirect_uri          text         NOT NULL,
  code_challenge        varchar(128) NOT NULL,
  resource              varchar(500),
  scopes                text[]       NOT NULL,
  company_ids           integer[],                     -- NULL = all brands
  grant_days            integer      NOT NULL,
  expires_at            timestamp    NOT NULL,
  used_at               timestamp,
  created_at            timestamp    NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
  id          serial PRIMARY KEY,
  token_hash  varchar(64) NOT NULL UNIQUE,
  kind        varchar(8)  NOT NULL,                    -- 'access' or 'refresh'
  key_id      integer     NOT NULL REFERENCES mcp_api_keys (id) ON DELETE CASCADE,
  client_id   integer     NOT NULL REFERENCES mcp_oauth_clients (id) ON DELETE CASCADE,
  scopes      text[]      NOT NULL,
  expires_at  timestamp   NOT NULL,
  revoked_at  timestamp,
  created_at  timestamp   NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_mcp_oauth_tokens_key ON mcp_oauth_tokens (key_id);
