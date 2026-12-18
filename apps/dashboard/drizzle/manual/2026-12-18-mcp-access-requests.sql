-- Let users request MCP access from the dashboard (AI Tools → Request MCP Access).
--
-- Adds three nullable columns to mcp_account_access:
--   requested_at  when the user last asked for access
--   request_note  what they said they'll use it for (optional, max 1000 chars in the app)
--   declined_at   when an admin last declined a request
-- A request is pending while enabled = false and requested_at is newer than
-- declined_at. Plus a partial index so the admin "MCP requests" filter stays fast.
--
-- Additive only: changes no data; drops nothing. Safe to re-run.
--
-- Run against the live Supabase database (the one production uses), e.g.
--   psql <supabase connection> -f apps/dashboard/drizzle/manual/2026-12-18-mcp-access-requests.sql

ALTER TABLE mcp_account_access ADD COLUMN IF NOT EXISTS requested_at timestamp;
ALTER TABLE mcp_account_access ADD COLUMN IF NOT EXISTS request_note text;
ALTER TABLE mcp_account_access ADD COLUMN IF NOT EXISTS declined_at  timestamp;

CREATE INDEX IF NOT EXISTS idx_mcp_account_access_requested
  ON mcp_account_access (requested_at)
  WHERE requested_at IS NOT NULL AND enabled = false;
