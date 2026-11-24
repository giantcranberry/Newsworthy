-- Pitch sender (media lists via Resend): one row per release per recipient.
--
-- Unsubscribes and bounces reuse the existing `suppressions` table (no change
-- to it). A row there blocks an address when scope is NULL, '' or 'all'
-- (every brand) or equals the brand's company.uuid (that brand only).
--
-- Additive only: creates one table and two indexes; drops nothing.

CREATE TABLE IF NOT EXISTS pitch_sends (
  id                    serial PRIMARY KEY,
  pr_id                 integer NOT NULL REFERENCES releases (id) ON DELETE CASCADE,
  company_id            integer NOT NULL,
  pitch_group_id        integer NOT NULL,
  crm_contact_id        integer,            -- set for user-list recipients
  curated_journalist_id integer,            -- set for Newsworthy Curated recipients
  email                 varchar(128) NOT NULL,
  email_md5             varchar(32)  NOT NULL, -- md5(lower(trim(email)))
  first_name            varchar(64),
  -- queued | sent | delivered | failed | bounced | complained | suppressed
  status                varchar(16)  NOT NULL DEFAULT 'queued',
  resend_id             varchar(64),
  error                 text,
  attempts              integer      NOT NULL DEFAULT 0,
  created_at            timestamptz  NOT NULL DEFAULT now(),
  sent_at               timestamptz,
  delivered_at          timestamptz,
  opened_at             timestamptz,
  bounced_at            timestamptz,
  complained_at         timestamptz,
  unsubscribed_at       timestamptz,
  CONSTRAINT pitch_sends_one_per_release UNIQUE (pr_id, email_md5),
  CONSTRAINT pitch_sends_resend_id_unique UNIQUE (resend_id)
);

-- The sender's work queue.
CREATE INDEX IF NOT EXISTS pitch_sends_queued_idx
  ON pitch_sends (pr_id)
  WHERE status = 'queued';

CREATE INDEX IF NOT EXISTS pitch_sends_company_idx
  ON pitch_sends (company_id, created_at);
