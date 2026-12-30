-- MCP on for every account.
--
-- The code now treats "no mcp_account_access row" as on, so new accounts need
-- no row. Only enabled = FALSE (an admin switching an account off) blocks MCP.
-- 1. Rows created from now on default to on.
-- 2. Every existing "off" row (pending or declined requests, and accounts an
--    admin switched off) is switched on. Request history columns are kept.
--
-- Run after 2026-12-29-multi-brand-features-default-on.sql: MCP also needs
-- users.is_agency = TRUE.

ALTER TABLE mcp_account_access ALTER COLUMN enabled SET DEFAULT TRUE;

UPDATE mcp_account_access
SET enabled = TRUE, enabled_at = NOW(), updated_at = NOW()
WHERE enabled = FALSE;
