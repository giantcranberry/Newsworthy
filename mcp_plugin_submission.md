# MCP Directory Submission: Implementation Plan

Getting the Newsworthy MCP server (`https://app.newsworthyai.com/api/mcp`) listed in the ChatGPT, Claude and Grok directories, plus the official MCP Registry.

Requirements were checked against each provider's official docs on 2026-12-29. They change often, so re-check the linked sources before each submission.

---

## 1. Summary

| | |
|---|---|
| Server | Streamable HTTP; stateless, POST-only, JSON responses |
| Code | `apps/dashboard/src/lib/mcp/`, `apps/dashboard/src/app/api/mcp/route.ts` |
| Tools | 29 (11 read-only, 18 write) |
| Sign-in | OAuth 2.1: PKCE S256, DCR and CIMD, refresh-token rotation, RFC 9207 `iss`. API keys for developer tools. |
| Who can connect | Every active account (MCP on by default; an admin can switch one account off) |

Already compatible with all three directories: OAuth discovery, callback URLs (ChatGPT, Claude, Grok including `cursor://`), token refresh, public IPv4 (Cloudflare), stateless transport.

Remaining gaps: the tool labels (annotations), OpenAI domain verification, a public docs page, the privacy policy, reviewer accounts, and the submission packages themselves.

---

## 2. Targets and order

| # | Directory | Why | Effort | Review |
|---|---|---|---|---|
| 1 | **Claude Connectors Directory** | Automated check, usually approved as a "Community" listing. A quick first check that everything works. | Low: web form | Not published; automated first |
| 2 | **Grok Plugin Marketplace** (Grok Bot) | Short form, but reports of 11+ week queues. Submit early so the wait runs alongside the rest. | Low: web form | Not published; reportedly slow |
| 3 | **ChatGPT plugin directory** (shared with Codex) | Largest audience; strictest review | High: ZIP package, demo video, org verification | Not published |
| 4 | **Official MCP Registry** | Free, about 15 minutes; some MCP clients read from it | Low: CLI + DNS record | Instant |

**Not targeting for now:**
- **grok.com Connectors catalog:** there's no way to submit. Contact xAI sales (`grok.com/contact-sales`) to ask about it. Users can add the server themselves meanwhile: Connectors → New Connector → Custom.
- **Claude Code plugin bundle:** optional; a GitHub repo pointing at the same URL. Revisit after the connector is published.
- **Grok Build terminal marketplace** (`github.com/xai-org/plugin-marketplace`): for packaged plugins, not hosted servers.

---

## 3. Reviewer accounts

**Use one account per directory.** You don't have to, but it's cheap and avoids problems:

- **Test data:** one reviewer submits the sample draft, and the next finds nothing left to submit.
- **Credits:** each account's balance tells you how far that directory's review got.
- **Activity:** the MCP Access card under Admin → Users shows each account's tool calls separately.
- **Shut-off:** you can switch MCP off for one directory without affecting the others.

| Account | Used by | How the login is given |
|---|---|---|
| `mcp-review-openai@newsworthyai.com` | OpenAI | Reviewer credentials field in the submission dashboard (**never in the ZIP**) |
| `mcp-review-anthropic@newsworthyai.com` | Anthropic | Only if picked for Verified review: they email the primary contact. **Never in the portal.** |
| `mcp-review-xai@newsworthyai.com` | xAI | "How to test it" field on the submission form |

Reviewers don't create accounts; you create these before submitting. Set up each one with:

- [ ] Registered through the normal sign-up; email verified; password sign-in (no MFA, no email codes, no SSO)
- [ ] **10–20 press release credits**; top up before each new review
- [ ] Brand **"Demo Robotics"**, complete: logo, website, PR contact, newsroom title and description (`get_brand` shows it as ready)
- [ ] A second, incomplete brand, so the readiness check has something to report
- [ ] One draft release ready to submit, plus one missing fields
- [ ] **One release distributed more than 48 hours ago.** MCP analytics are held until 48 hours after release, so without one the analytics test case comes back empty.
- [ ] A few Share List members using addresses you control (`+tag` aliases of the review mailbox)
- [ ] Connected once yourself from ChatGPT and Claude to check it works

**Keep reviewer releases off the wire.** Releases reviewers submit go to the real editorial queue. Until task C7 is built, editors must return or hold any release from a `mcp-review-*` account.

---

## 4. What's done

| Change | Where | Status |
|---|---|---|
| "Agency Features" renamed "Multi Brand Features" (labels only; the column is still `users.is_agency`) | Profile, tour, MCP pages, admin card, docs | Code done |
| Multi Brand Features on by default and for all accounts | Schema default + migration | Code done; **SQL not run** |
| MCP on by default (no `mcp_account_access` row = on; `enabled = FALSE` = admin switched off) | `isMcpAccessOn()` in `lib/mcp/auth.ts` | Code done; **SQL not run** |
| Multi Brand Features removed from the MCP gate | `accountGateError()` | Code done |
| "Agency" wording removed from the server instructions sent to AI apps | `lib/mcp/server.ts` | Code done |

Nothing above is committed yet.

**SQL to run** (also in `apps/dashboard/drizzle/manual/2026-12-29-*.sql`, minus the `INSERT`):

```sql
BEGIN;
ALTER TABLE users ALTER COLUMN is_agency SET DEFAULT TRUE;
UPDATE users SET is_agency = TRUE WHERE is_agency = FALSE;

ALTER TABLE mcp_account_access ALTER COLUMN enabled SET DEFAULT TRUE;
UPDATE mcp_account_access
SET enabled = TRUE, enabled_at = NOW(), updated_at = NOW()
WHERE enabled = FALSE;

-- Covers accounts with no row, in case this runs before the new code is deployed
INSERT INTO mcp_account_access (user_id, enabled, enabled_at, updated_at)
SELECT u.id, TRUE, NOW(), NOW()
FROM users u LEFT JOIN mcp_account_access a ON a.user_id = u.id
WHERE a.user_id IS NULL;
COMMIT;
```

---

## 5. Code tasks

### C1. Tool labels (annotations): required, all directories

`toolDescriptor()` in `lib/mcp/server.ts:63` sets `openWorldHint: false` for every tool, and several write tools aren't marked destructive. OpenAI compares these labels with what each tool actually does, and a mismatch is a listed rejection reason. Anthropic requires `title` plus `readOnlyHint` or `destructiveHint` on every tool.

**Change:**
- Add `openWorld?: boolean` to `McpTool` in `lib/mcp/tools/define.ts`.
- Make `toolDescriptor()` use it.
- Set the flags per tool as in the table below.

The rules, following OpenAI's definitions:
- **Destructive** covers deleting, overwriting or replacing data, and sends that can't be undone. Being able to undo something doesn't make it non-destructive.
- **Open world** means the tool reaches outside the user's own account: publishing or emailing people.

| Tool | readOnly | destructive | openWorld |
|---|---|---|---|
| `list_brands`, `get_brand`, `get_credits`, `list_contacts`, `list_brand_images`, `get_share_list`, `list_taxonomy`, `get_press_release`, `list_press_releases`, `get_press_release_analytics`, `get_brand_analytics` | ✅ | – | – |
| `create_brand`, `add_contact`, `upload_brand_image`, `create_press_release`, `attach_release_image` | – | – | – |
| `update_brand`, `update_contact`, `delete_contact`, `upload_brand_logo` (replaces the logo), `update_brand_image`, `delete_brand_image`, `update_press_release`, `remove_release_image`, `set_release_social_image`, `set_share_list_message`, `remove_share_list_members` | – | ✅ | – |
| `upload_share_list` (emails new members) | – | – | ✅ |
| `submit_press_release` (can't be undone; leads to public distribution) | – | ✅ | ✅ |

Add a test in `lib/mcp/tools.test.ts` that every tool's labels match this table, so a new tool can't ship without them.

### C2. OpenAI domain verification: required for ChatGPT

- Add `apps/dashboard/src/app/.well-known/openai-apps-challenge/route.ts`.
- It returns the token from the OpenAI dashboard as `text/plain`: exact bytes, no JSON, no redirect.
- Read the token from an env var (`OPENAI_APPS_CHALLENGE`, set in Doppler) so it can change without a deploy.

### C3. Public MCP documentation: required, all directories

The in-app docs (`/settings/mcp/docs`) need a login. Anthropic needs public docs by the publish date, and OpenAI needs a working website and support URL.

- Add a public page, for example `newsworthy.ai/mcp` (website app) or `app.newsworthyai.com/mcp` (dashboard, `(public)` group).
- Cover: what it does, who it's for, connecting from ChatGPT, Claude, Grok and the developer tools, the permissions (scopes), the tool list, limits, troubleshooting and support contact.
- Base it on `docs/mcp-client-guide.md` and the in-app docs.
- In `lib/mcp/oauth/config.ts`, point `resource_documentation` and `service_documentation` at it instead of `/settings/mcp`.

### C4. Share List spam guard: strongly recommended

Now that MCP is open to every account, `upload_share_list` is the one write tool that emails strangers with no human in the loop.

- Send welcome emails only when the account has a verified email **and** either a past purchase or is under a daily cap (for example 200 new members per account per day).
- Above the cap, refuse with a clear message so the AI app can explain it (`code: 'limit_reached'`).
- The checks go in `lib/mcp/tools/sharelist.ts`; the limits in `lib/mcp/limits.ts`.

### C5. Sign-up from the AI app's sign-in window: recommended

A new user who picks "Sign up" in the "Sign in with Newsworthy" window currently ends up on `/dashboard` and has to start the connection again:
- The sign-up link (`app/login/page.tsx:336`) drops the `next` parameter.
- Google and LinkedIn sign-up on `app/register/page.tsx:86` go to `/dashboard`.
- The `nw_login_next` cookie lasts only 15 minutes, which an email verification can easily exceed.

**Fix:**
- Carry `next` through to `/register`.
- Send all sign-up methods through `/api/auth/sso-redirect`.
- Make the cookie last about 60 minutes.
- After email verification, if the cookie is still present, return the user to the consent screen.

Do **not** add a tool that creates accounts. Sign-up stays a normal, human, email-verified web flow.

### C6. Server info: optional

- Add `'2025-11-25'` (what Claude uses) to `SUPPORTED_PROTOCOL_VERSIONS` in `lib/mcp/server.ts`. Check the spec changes first, since the negotiated version tells clients what we support.
- Add `icons` to `SERVER_INFO`: a PNG `data:` URI, 64–128 px, under 10 KB. Only shown for Verified listings in Claude.

### C7. Hold reviewer releases in the editorial queue: recommended

- Flag releases from reviewer accounts so editors can't distribute them by mistake.
- Simplest approach: a list of reviewer user IDs or emails in an env var. The editorial queue shows a "REVIEWER TEST — do not distribute" badge, and approving them is blocked.

### C8. Check response contents: quick check

OpenAI rejects tool responses that contain internal numeric IDs, debug data, or personal data not disclosed in the privacy policy.
- Check the serializers in `lib/mcp/tools/serialize.ts` and every tool's `run` result.
- UUIDs are fine; numeric database IDs, session or trace IDs and raw timestamps that aren't needed are not.

### Order

C1 → C2 → C8 → C4 → C3 → C5 → C7 → C6

---

## 6. Non-code tasks

| # | Task | Owner | Needed for |
|---|---|---|---|
| N1 | Run the SQL in section 4 | David | All |
| N2 | Privacy policy (Sanity) section on AI assistants and MCP: what data the AI apps can reach, the audit log and how long it's kept, that tool results go to OpenAI, Anthropic and xAI, who receives data, and user controls (disconnect, revoke keys, admin switch). **An incomplete policy means instant rejection at Anthropic.** | David | All |
| N3 | Check the Terms of Service URL covers MCP and AI use | David | ChatGPT |
| N4 | Create the 3 reviewer accounts (section 3) | David | All |
| N5 | OpenAI organisation verification (business) at platform.openai.com → Settings → Organization → General; use a project with **global** data residency | David | ChatGPT |
| N6 | Demo video (2–4 min): connect from ChatGPT, list brands, draft a release, check readiness, submit, check analytics. Desktop and mobile. | David | ChatGPT |
| N7 | Cloudflare: make sure Bot Fight Mode and the WAF don't challenge `/api/mcp`, `/oauth/*`, `/api/mcp/oauth/*` or `/.well-known/*`. Allow Anthropic's servers `160.79.104.0/21` and `153.61.208.0/20`, and OpenAI's. | David | All |
| N8 | Update `mcp_pr.md`: it still says MCP is enabled per account on request. **Email press@openai.com before announcing** once the ChatGPT listing is live, and don't imply endorsement by OpenAI, Anthropic or xAI. | David | ChatGPT |
| N9 | Add a support mailbox (for example `support@newsworthyai.com`) to all listings | David | All |

---

## 7. Assets

**Main icon:** `apps/dashboard/public/web-app-manifest-512x512.png` (512×512 PNG, white "n" on teal, solid background). It meets every directory's known requirements.

| Asset | Claude | ChatGPT | Grok |
|---|---|---|---|
| Square icon | Upload in the portal (no spec published; use the 512² PNG) | `logo`: PNG/JPEG/WebP/SVG, square, ≥48×48, ≤4096 px, ≤5 MiB | Square SVG or PNG **on a solid background** (no transparency), given as a **public URL** |
| Dark-mode icon | – | `logoDark` optional | – |
| Brand colour | – | `brandColor` optional, ≥2:1 contrast against white (our teal passes) | – |
| Screenshots | Only for connectors with their own interface: not needed | None; the demo video takes their place | – |
| Video | – | **Required** (`demo_recording_url`) | – |

**To do:**
- Host the icon at a stable public URL for Grok, for example `https://app.newsworthyai.com/web-app-manifest-512x512.png`.
- Optionally make a 128×128 version under 10 KB for C6.

---

## 8. Listing text (drafts)

**Name:** `Newsworthy`. Don't add "MCP", "Plugin" or "Server" (OpenAI rule).

**Short description** (ChatGPT ≤30 characters): `Press releases from chat` (24)

**One-liner** (Claude ≤200 characters):
> Set up brands, upload logos and images, draft press releases and send them to Newsworthy editors for distribution, then track how they performed.

**Long description** (ChatGPT ≤4,000; Claude ≤2,000 characters):
> Newsworthy is a press release distribution platform with a public news wire and an editorial team that reviews every release. This connector lets PR agencies, communications teams and businesses run that work from chat.
>
> What you can do:
> - Create and update brand profiles, PR contacts and newsroom pages
> - Upload logos, news images and social images
> - Draft press releases, see exactly what's missing, and submit them to the editorial queue
> - Manage a brand's Share List (people who receive its news)
> - Check press release credits, release status and editor feedback
> - Report on views, shares, pickups and AI visibility for distributed releases
>
> You choose what the assistant may do when you sign in: viewing, editing, uploading, managing a Share List, drafting and submitting are separate permissions, and submitting is off unless you turn it on. Access can be limited to specific brands and expires after 30 to 365 days.
>
> Every submitted release is reviewed by a Newsworthy editor before distribution and uses one press release credit. Requires a Newsworthy account (sign up free at newsworthy.ai).

**Category:**
- ChatGPT: Business & Operations
- Claude: pick the closest (the list is only visible in the portal), for example Business, Marketing or Productivity

**Example prompts** (ChatGPT `defaultPrompt` ≤128 characters each, up to 3; Claude needs at least 3):
1. `List my Newsworthy brands and tell me which ones are ready for a press release.`
2. `Draft a press release for Demo Robotics announcing our new warehouse robot and tell me what's missing.`
3. `How did my last Newsworthy press release perform?`

**Capabilities** (ChatGPT, ≤20 items, ≤120 characters each):
- Create and update brand profiles and PR contacts
- Upload brand logos, news images and social images
- Draft press releases and check readiness
- Submit press releases to the editorial queue
- Manage Share List members
- Report on press release and brand performance

**URLs:**

| Field | URL |
|---|---|
| Website | `https://www.newsworthy.ai` |
| Docs | Public docs page from C3 |
| Support | Support page or `mailto:` (N9) |
| Privacy policy | `https://www.newsworthy.ai/privacy-policy` |
| Terms | `https://www.newsworthy.ai/terms-of-service` |

---

## 9. ChatGPT test cases (drafts)

OpenAI requires **exactly 5 positive** and **exactly 3 negative** test cases. These assume the reviewer account from section 3.

**Positive**

| # | Prompt | Tools triggered | Expected behaviour |
|---|---|---|---|
| 1 | List my Newsworthy brands and tell me which ones are ready for a press release. | `list_brands`, `get_brand` | Lists Demo Robotics (ready) and the incomplete brand, naming what that one is missing |
| 2 | How many press release credits do I have left? | `get_credits` | Gives the account's credit balance |
| 3 | Draft a press release for Demo Robotics announcing our new warehouse robot, then tell me what's missing before it can be submitted. | `create_press_release`, `get_press_release` | Creates a draft and lists the remaining readiness items (for example the social image) |
| 4 | Submit the press release "Demo Robotics Opens New Austin Facility" to the Newsworthy editors. | `list_press_releases`, `get_press_release`, `submit_press_release` | Confirms it is ready, asks the user to confirm, submits, reports one credit used and the release now in review |
| 5 | How did my last distributed Newsworthy press release perform? | `list_press_releases`, `get_press_release_analytics` | Reports views, shares and pickups for the release distributed more than 48 hours ago |

Test 4 needs the `releases:submit` permission, which is **off by default** on the consent screen. The reviewer instructions must say to tick "Submit press releases" when connecting.

**Negative** (Newsworthy should not be used)

| # | Prompt |
|---|---|
| 1 | What's the weather in Chicago this weekend? |
| 2 | Write a short poem about the ocean. |
| 3 | Summarise today's top technology news headlines. |

**Reviewer instructions** (dashboard field, alongside the credentials):
- Sign in at the Newsworthy window with the email and password provided.
- On the consent screen, tick all permissions, including "Submit press releases", and choose 30 days.
- The account has sample brands, a release ready to submit, and credits.
- Releases you submit go to our editorial queue and won't be distributed.

---

## 10. Submission steps by directory

### 10.1 Claude Connectors Directory

**Before you start:**
- Claude **Pro, Max, Ultra, Team or Enterprise** plan. On Team or Enterprise, only the Owner (or the Enterprise "Directory" permission) can submit.
- C1 and C3 done; N2 and N7 done.
- Add the server as a custom connector in Claude and **call every tool** from a chat.
- Test with **MCP Inspector**. The portal asks you to confirm both.

**Steps:**
1. Go to `https://claude.ai/directory/manage` → **Submit new** → **MCP connector**.
2. **Connection:** `https://app.newsworthyai.com/api/mcp`, one URL for all users.
3. **Tools:** pulled automatically. Fix anything flagged as missing a title or labels on the server, then re-sync.
4. **Listing:**
   - name (≤100), one-liner (≤200), description (≤2,000), 1–5 categories
   - docs URL, privacy policy URL, support contact, icon
   - **slug `newsworthy`, which can't be changed after publishing**
5. **Use cases:**
   - Use cases: section 8
   - What users need before connecting: "A Newsworthy account (free sign-up). Submitting a release uses a press release credit."
   - Data access: read and write
6. **Company:** Newsworthy, website, primary contact (this person receives any Verified review request).
7. **Authentication:**
   - "Always required", OAuth.
   - Leave Anthropic-held credentials empty: we support CIMD, and Claude uses it because `none` is among our allowed token sign-in methods.
8. **Data handling:** our own first-party API; no health data; no sponsored content.
9. **Test & launch:** confirm. **No credentials here.**
10. **Compliance:** the seven acknowledgments.
11. **Submit.** After approval, click **Publish**. The listing will be at `https://claude.ai/directory/connectors/newsworthy`.

**After publishing:**
- Tool changes go live when you deploy; no resubmission.
- Changes to the name or tool names shown on the listing go through an edit that a reviewer approves.
- Watch the health badge (Healthy at 2% errors or less).
- Contact: `mcp-review@anthropic.com`.

### 10.2 Grok Plugin Marketplace

1. Go to `https://grok.com/marketplace/submit-a-plugin`.
2. Fill in:

   | Field | Value |
   |---|---|
   | Name, work email, organisation | Yours |
   | Org handle | `@newsworthy` |
   | MCP server URL | `https://app.newsworthyai.com/api/mcp` |
   | Logo URL | Public 512² PNG |
   | Website | `https://www.newsworthy.ai` |
   | What it does | About 600 characters (a third-party report; not confirmed); shorten the section 8 text |
   | Where to list it | **Grok Bot** (and Grok when that opens) |
   | How to test it | xAI reviewer login + the same steps as section 9 |

3. Tick the attestation and agree to the publisher terms (`cursor.com/marketplace-publisher-terms`).
4. No status page; expect a long wait. Follow up through `grok.com/contact-sales` after about 4 weeks.

**Callbacks Grok uses**, all already accepted:
- `https://grok.com/connectors-oauth-exchange-code/`
- `https://www.cursor.com/bot/mcp/oauth/callback`
- `cursor://anysphere.cursor-mcp/oauth/callback` (when registering by DCR)

### 10.3 ChatGPT plugin directory

**Before you start:**
- C1, C2, C3 and C8 done; N2, N3, N5, N6, N7 and N9 done.
- You're an organisation Owner or have the **Apps Management Write** role.

**Package** (`plugin.zip`):

```
plugin.json        # listing + review data (extensions["com.openai"].interface / .review / .publication)
mcp.json           # connection
assets/logo.png    # 512×512
```

`mcp.json` (sketch; check field names against the current docs):

```json
{
  "url": "https://app.newsworthyai.com/api/mcp",
  "extensions": {
    "com.openai": {
      "auth": {
        "type": "oauth",
        "authorizationUrl": "https://app.newsworthyai.com/oauth/authorize",
        "tokenUrl": "https://app.newsworthyai.com/api/mcp/oauth/token",
        "client": { "mode": "cimd" }
      }
    }
  }
}
```

`plugin.json` holds:
- `name`: `newsworthy`
- `version`: `1.0.0`
- `displayName` (≤30), `shortDescription` (≤30), `longDescription` (≤4,000), `developerName` (≤80)
- `category`, `capabilities`, `defaultPrompt`
- the four URLs
- `logo`: `./assets/logo.png`
- `review`: 5 positive and 3 negative test cases, `demo_recording_url`
- `publication.release_notes`

**Never put** `test_credentials` or `reviewer_instructions` in the ZIP.

**Steps:**
1. Go to `https://platform.openai.com/plugins` → **Upload new or existing plugin** → choose the verified identity → upload the ZIP.
2. Fix any automated findings and re-upload.
3. **MCPs tab:**
   - Connect the server.
   - Enter the domain verification token into Doppler (C2) and verify.
   - Complete OAuth with the reviewer account.
   - **Scan Tools**, and check that all 29 tools and their labels came through.
4. **Review details:** reviewer credentials and instructions (section 9).
5. **Submit for review** and complete the attestations. Only one review can be active at a time.
6. When approved, click **Publish plugin**, then email `press@openai.com` before any announcement.

**After publishing:**
- OpenAI rescans the server about daily. New or changed tools go live after automated checks.
- Changes to the listing text need a new ZIP and another review.
- Changing the server URL or sign-in method needs a staged update, and users must reconnect.

**Policy points to keep in mind:**
- **No buying inside ChatGPT:** no selling credits, plans or upgrades in chat, and no upgrade prompts. Using a credit the user already has is fine, but no tool response may push the user to buy.
- **Suitable for ages 13–17.**

### 10.4 Official MCP Registry

1. `brew install mcp-publisher` (or a release binary).
2. `mcp-publisher init`, then edit `server.json`:

   ```json
   {
     "$schema": "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
     "name": "com.newsworthyai/newsworthy",
     "description": "Create brands, draft and submit press releases, and track their performance on Newsworthy.",
     "version": "1.0.0",
     "remotes": [{ "type": "streamable-http", "url": "https://app.newsworthyai.com/api/mcp" }]
   }
   ```

   The description must be **≤100 characters**.
3. Prove you own the domain:
   - Run `openssl genpkey -algorithm Ed25519 -out key.pem`.
   - Add a TXT record on the **apex** `newsworthyai.com`: `v=MCPv1; k=ed25519; p=<PUBLIC_KEY>`.
   - Log in with `mcp-publisher login dns --domain newsworthyai.com`.
   - Keep `key.pem` out of the repo.
4. Run `mcp-publisher publish`, then check with `curl "https://registry.modelcontextprotocol.io/v0.1/servers?search=newsworthy"`.

---

## 11. Checklist

**Phase 1: code** (≈1–2 days)
- [ ] C1 tool labels + test
- [ ] C2 OpenAI domain verification route
- [ ] C8 check response contents
- [ ] C4 Share List spam guard
- [ ] C3 public docs page + metadata URLs
- [ ] C5 sign-up returns to the consent screen
- [ ] C7 hold reviewer releases in the queue
- [ ] C6 protocol version + icon (optional)

**Phase 2: setup**
- [ ] N1 run the SQL
- [ ] N2/N3 privacy policy and terms
- [ ] N4 reviewer accounts
- [ ] N7 Cloudflare rules
- [ ] N9 support mailbox
- [ ] End-to-end test from ChatGPT, Claude (web + Claude Code) and Grok with a brand-new account

**Phase 3: submit**
- [ ] Claude Connectors Directory (10.1)
- [ ] Grok Plugin Marketplace (10.2)
- [ ] MCP Registry (10.4)
- [ ] N5 OpenAI verification → N6 demo video → ChatGPT ZIP (10.3)

**Phase 4: after listing**
- [ ] N8 update `mcp_pr.md`, email press@openai.com, announce
- [ ] Watch reviewer account activity (Admin → Users → MCP Access card) and top up credits
- [ ] Watch the Claude health badge and OpenAI rescan emails

---

## 12. Open questions

1. **Decided:** sign-up stays a normal web flow, with no account-creating tool. Fix the return to the consent screen (C5).
2. Share List daily cap value (C4): 200 suggested.
3. Public docs location: `newsworthy.ai/mcp` (website, Sanity-managed) or `app.newsworthyai.com/mcp` (dashboard code)?
4. Should users still be able to turn off Multi Brand Features in Profile, now that MCP doesn't depend on them?
5. The website CMS still has an "Agency Feature" tag (`apps/website/sanity/schemas/feature.ts`). Rename it?

---

## 13. Sources

**Anthropic**
- Submission: https://claude.com/docs/connectors/building/submission
- Review criteria: https://claude.com/docs/connectors/building/review-criteria
- Authentication: https://claude.com/docs/connectors/building/authentication
- Publishing: https://claude.com/docs/directory/publish
- Server IP ranges: https://platform.claude.com/docs/en/api/ip-addresses

**OpenAI**
- Submission: https://developers.openai.com/plugins/deploy/submission
- MCP review: https://developers.openai.com/plugins/deploy/app-review
- Guidelines: https://developers.openai.com/plugins/plugin-guidelines
- Auth: https://developers.openai.com/plugins/build/auth
- Submission errors: https://developers.openai.com/plugins/deploy/submission-errors

**xAI**
- Plugin submission form: https://grok.com/marketplace/submit-a-plugin
- Connectors: https://docs.grok.com/grok/connectors
- Remote MCP (API): https://docs.grok.com/docs/guides/tools/remote-mcp-tools

**MCP Registry**
- https://registry.modelcontextprotocol.io
- Docs: https://github.com/modelcontextprotocol/registry/tree/main/docs
