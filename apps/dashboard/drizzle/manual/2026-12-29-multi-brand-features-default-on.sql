-- Multi Brand Features (formerly "Agency Features") on for every account.
--
-- The column keeps its name (users.is_agency); only the product name changed.
-- 1. New accounts get the features by default.
-- 2. Every existing account is switched on. Users can still turn them off in
--    Profile.

ALTER TABLE users ALTER COLUMN is_agency SET DEFAULT TRUE;

UPDATE users SET is_agency = TRUE WHERE is_agency = FALSE;
