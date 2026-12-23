# Newsworthy MCP: Client Guide

This guide explains how to connect an AI tool (ChatGPT, Claude, Grok, Claude Code, Cursor, VS Code or your own agent) to your Newsworthy account, so it can manage your brands and send press releases to our editors on your behalf.

**Server URL:** `https://app.newsworthyai.com/api/mcp`

## Start here

**Connect your AI tool**

| Tool | How it connects |
|---|---|
| [ChatGPT](#chatgpt) | Sign in |
| [Claude (web, desktop, mobile)](#claude-claudeai-desktop-app-and-mobile) | Sign in |
| [Grok](#grok) | Sign in |
| [Claude Code](#claude-code) | Sign in or MCP key |
| [Cursor](#cursor) | Sign in or MCP key |
| [VS Code (GitHub Copilot)](#vs-code-github-copilot) | Sign in or MCP key |
| [OpenAI and xAI APIs](#the-openai-and-xai-apis) | MCP key |
| [Other apps and your own agent](#other-apps-and-your-own-agent) | MCP key |

*Sign in:* add the server URL in the app and sign in with Newsworthy; no key needed. *MCP key:* create a key on **Advanced AI Tools → Manage MCP** (`/settings/mcp`) and paste it into the tool.

**Then ask it to do something:** [set up a brand](#set-up-a-brand) · [add logos and images](#add-logos-and-images) · [write a press release](#write-a-press-release) · [submit for distribution](#submit-for-distribution) · [manage a Share List](#manage-a-share-list) · [check credits and status](#check-credits-and-status) · [report on results](#report-on-results)

## What you can do with it

- Create and update brand profiles, newsroom settings and PR contacts
- Upload brand logos, news images and social images
- View and update your Share List
- Draft press releases, attach images, and check what is still missing
- Submit press releases to the Newsworthy editorial queue
- Report on how distributed releases performed, one at a time or across up to 12 of a brand's releases, and compare by day of week, time of day, month, headline and body length, tone and more

Submitted releases go straight to our editors and **skip stakeholder approval**. Each submission uses one press release credit.

## Before you start

MCP access is turned on by a Newsworthy administrator for each account. You need all three of these:

1. **Agency Features** are on for your account.
2. **MCP access is enabled** for your account. If you don't see it, ask your Newsworthy contact to enable it.
3. **A way in:** sign in from a chat app (ChatGPT, Claude, Grok), or an MCP key that you create yourself (see below).

If **Advanced AI Tools → Manage MCP** says your account isn't eligible, use **Advanced AI Tools → Request MCP Access**. The full documentation is under **Advanced AI Tools → Documentation** (`/settings/mcp/docs`).

## Step 1: Create an MCP key (skip this if you sign in)

1. Sign in to Newsworthy and open **MCP Access** (`/settings/mcp`).
2. Click **Create MCP Key**.
3. Give the key a name that says where it will be used, for example `Claude - drafting`.
4. Choose the permissions the assistant needs (see the table below). Start with the smallest set.
5. Optional: limit the key to specific brands. Keys without a limit can reach every brand in your account and are the only keys that can create new brands.
6. Choose an expiry (30, 90, 180 or 365 days).
7. Click **Create Key** and copy the key right away. **It is shown only once.**

Keys look like `nw_mcp_` followed by a long string. Treat them like passwords: don't paste them into shared documents, chats or screenshots.

To stop an assistant from having access, click the trash icon next to the key. Revoking takes effect immediately.

## Permissions

| Permission | What it allows |
|---|---|
| `brands:read` | View brands, contacts, images, Share List and credit balances |
| `brands:write` | Create and edit brand profiles, newsroom settings and PR contacts |
| `assets:write` | Upload, replace and delete logos and news/social images |
| `sharelist:write` | Add, edit and remove Share List members |
| `releases:read` | View press releases and what they still need |
| `releases:write` | Create and edit press release drafts and attach their images |
| `releases:submit` | Send press releases to the editorial queue (uses a credit) |
| `analytics:read` | View performance analytics for distributed releases and brands (always included) |

An assistant only sees the tools that match its key's permissions. A key with only `releases:write` can draft releases but cannot submit them.

## Step 2: Connect your AI tool

Every tool uses the same server URL, `https://app.newsworthyai.com/api/mcp`, in one of two ways:

- **Sign in with Newsworthy** (ChatGPT, Claude, Grok, and optionally Claude Code, Cursor and VS Code). Add the URL in the app; it sends you to a Newsworthy page where you sign in, check the app name and where you'll be sent back to, choose its permissions (everything except `releases:submit` is selected unless the app asked for specific ones), an optional brand limit and how long it stays connected, then click **Allow**. Connected apps are listed on **Advanced AI Tools → Manage MCP** (`/settings/mcp`), where you can disconnect them. Connecting the same app again replaces its earlier connection.
- **An MCP key**, sent in the `Authorization` header as `Bearer nw_mcp_...` (the bare key is also accepted).

### ChatGPT

*Sign in. Custom MCP servers are available on ChatGPT Business and Enterprise/Edu, on the web.*

1. In ChatGPT on the web, open **Plugins** (chatgpt.com/plugins), click the **+** button, then **Add custom MCP server**.
2. Enter the name `Newsworthy` (and a description if you like).
3. Under **Connection**, enter the MCP server URL `https://app.newsworthyai.com/api/mcp`, and choose **OAuth** as the authentication.
4. Review the warning, tick **I understand and want to continue**, then click **Create as a plugin**.
5. Sign in to Newsworthy when ChatGPT asks, choose permissions and click **Allow**.
6. Start a new chat, type **@** and pick Newsworthy, then ask: "List my Newsworthy brands." Mention it with @ again in follow-up messages.

In Business workspaces only admins and owners can create plugins for custom MCP servers; on Enterprise and Edu, admins can grant the **Create plugins with MCPs** permission. Developer mode isn't needed.

### Claude (claude.ai, desktop app and mobile)

*Sign in. Available on Free (one custom connector), Pro, Max, Team and Enterprise plans.*

1. **Individual plans:** open Settings → Connectors (`claude.ai/customize/connectors`), click **Add**, then **Add custom connector**. **Team and Enterprise:** an Owner first adds it under **Organization settings → Connectors**.
2. Enter the name `Newsworthy` and the server URL `https://app.newsworthyai.com/api/mcp`. Leave the advanced settings empty, and click **Add**.
3. Click **Connect**, sign in to Newsworthy, choose permissions and click **Allow**. On Team and Enterprise plans each member connects with their own Newsworthy account.
4. In a chat, open the **+** (tools) menu, make sure Newsworthy is on, and ask: "List my Newsworthy brands."

Connectors added on claude.ai also work in the desktop and mobile apps. To use a key instead, choose **No sign-in** and add the request header `authorization` with the value `Bearer nw_mcp_YOUR_KEY` (on Team and Enterprise plans, everyone then shares that key).

### Grok

*Sign in.*

1. Open grok.com/connectors and choose to add a custom connector.
2. Enter the name `Newsworthy` and the server URL `https://app.newsworthyai.com/api/mcp`.
3. Sign in to Newsworthy when Grok asks, choose permissions and click **Allow**.
4. In a chat, turn on the Newsworthy connector and ask: "List my Newsworthy brands."

### Claude Code

Sign in:

```bash
claude mcp add --transport http newsworthy https://app.newsworthyai.com/api/mcp
```

Then start Claude Code, type `/mcp`, choose **newsworthy** and **Authenticate**; your browser opens the Newsworthy sign-in page.

With an MCP key:

```bash
claude mcp add --transport http newsworthy https://app.newsworthyai.com/api/mcp \
  --header "Authorization: Bearer nw_mcp_YOUR_KEY"
```

Add `--scope user` to use it in every project. Never commit a key to a shared `.mcp.json`; use sign-in for shared projects.

### Cursor

Open **Cursor Settings → MCP** and add a server, or edit `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project).

Sign in (then click **Needs login** / **Connect** next to the server):

```json
{
  "mcpServers": {
    "newsworthy": { "url": "https://app.newsworthyai.com/api/mcp" }
  }
}
```

With an MCP key:

```json
{
  "mcpServers": {
    "newsworthy": {
      "url": "https://app.newsworthyai.com/api/mcp",
      "headers": { "Authorization": "Bearer nw_mcp_YOUR_KEY" }
    }
  }
}
```

### VS Code (GitHub Copilot)

Use Copilot Chat in Agent mode. Run **MCP: Add Server** from the Command Palette, or create `.vscode/mcp.json`.

Sign in (VS Code asks you to sign in when the server starts):

```json
{
  "servers": {
    "newsworthy": { "type": "http", "url": "https://app.newsworthyai.com/api/mcp" }
  }
}
```

With an MCP key (VS Code asks for it once and stores it securely):

```json
{
  "inputs": [
    { "type": "promptString", "id": "newsworthy-key", "description": "Newsworthy MCP key", "password": true }
  ],
  "servers": {
    "newsworthy": {
      "type": "http",
      "url": "https://app.newsworthyai.com/api/mcp",
      "headers": { "Authorization": "Bearer ${input:newsworthy-key}" }
    }
  }
}
```

### The OpenAI and xAI APIs

For your own code calling GPT or Grok models. Pass an MCP key in the remote MCP tool's `authorization` field on every request (OpenAI Responses API shown; the xAI API at `https://api.grok.com/v1/responses` takes the same fields):

```json
{
  "type": "mcp",
  "server_label": "newsworthy",
  "server_url": "https://app.newsworthyai.com/api/mcp",
  "authorization": "nw_mcp_YOUR_KEY",
  "require_approval": "always"
}
```

Keep `require_approval: "always"` unless the key lacks `releases:submit`, and use `allowed_tools` to limit what the model sees.

### Other apps and your own agent

Apps that take a JSON config (Windsurf, Cline and others) use the same `mcpServers` block as Cursor. Apps that only run local servers can bridge with `mcp-remote` (requires Node.js):

```json
{
  "mcpServers": {
    "newsworthy": {
      "command": "npx",
      "args": ["mcp-remote", "https://app.newsworthyai.com/api/mcp", "--header", "Authorization: Bearer nw_mcp_YOUR_KEY"]
    }
  }
}
```

Your own agent can use any MCP client library that supports Streamable HTTP, with the key in the `Authorization` header.

After connecting, ask something simple, such as "List my Newsworthy brands." If it returns your brands, you're connected.

## What you can ask

Replace the details with your own.

### Set up a brand

> Create a Newsworthy brand for Acme Robotics using the details on acmerobotics.com. Make Jane Doe (jane@acmerobotics.com) the PR contact, then tell me what's still missing.

Needs `brands:write`.

### Add logos and images

> Use this file as Acme Robotics' logo, and add the attached product photo as a news image.

Needs `assets:write`. Attach the files in the chat, or give a public link.

### Write a press release

> Draft a press release for Acme Robotics announcing our new warehouse robot, launching March 3. Use the product photo, and tell me anything that's still needed before it can be submitted.

Needs `releases:write`. Drafts stay in your account until submitted, and you can edit them in the dashboard.

### Submit for distribution

> Show me the final Acme Robotics release, then submit it for distribution.

Needs `releases:submit`. The release goes straight to editors (skipping stakeholder approval) and uses one credit. Read it before you confirm.

### Manage a Share List

> Add the people in this spreadsheet to Acme Robotics' Share List, and remove anyone from example.com.

Needs `sharelist:write`. New members get a welcome email.

### Check credits and status

> How many press release credits do I have left, and what's the status of my Acme Robotics releases? Did an editor leave any feedback?

Needs `brands:read` and `releases:read`.

### Report on results

> How did the Acme Robotics warehouse robot release perform? Show views, shares, pickups and AI visibility.

> Do my Acme Robotics releases since January do better on Tuesdays or Thursdays, in the morning or afternoon? Does headline length or tone make a difference?

Needs `analytics:read`. Statistics are only returned once the press release date is at least 48 hours old. Brand analytics cover up to 12 releases at a time. Each release lists its day of week, time of day, month, headline and body length, headline style, images, video and category, and `compare_by` averages performance by any of them. Tone isn't stored, so the headline and summary are included for your assistant to judge. With 12 releases or fewer, treat differences between small groups as hints, not proof.

## What to give your assistant

Your assistant knows every field and its limits from the tool definitions, so you don't need to list them. You do need to supply the content and files:

| Item | Needed for | Notes |
|---|---|---|
| Headline, abstract, body (HTML), dateline location | Press releases | All required before submission |
| PR contact | Press releases | Defaults to the brand's primary contact |
| Social image and brand logo | Submission | Social image needs alt text |
| News images and alt text | Press releases (optional) | Up to 20 per release. Alt text is required |
| Image file | Brand and release images | Up to 12 MB. Use a public `https://` link for large files |
| Share List people and consent | Share List | Up to 100 per upload. You must confirm they have agreed to receive emails |
| Publish time and timezone | Scheduling (optional) | Omit to publish when approved |

Submitting is final from the assistant's side and uses one credit. Ask your assistant to run a readiness check first.

## Step 3: Set up a brand

A brand must be complete before a press release can be submitted. Ask your assistant to check and fill in:

- **Profile:** name, website, address, phone and email (`get_brand`, `update_brand`)
- **Newsroom:** newsroom address (`newsroom_uri`), title and description
- **Logo:** `upload_brand_logo`
- **PR contact:** at least one, with a primary contact (`add_contact`, `update_contact`, `list_contacts`)
- **Social image:** a brand social image, used for the release (`upload_brand_image` with `kind: "social"`)

`get_brand` shows what is still missing in its readiness checklist.

Adding a new brand (`create_brand`) requires a key that is not limited to specific brands.

## Step 4: Upload images

Brand images and release images need:

- **Alt text:** a short description of the image. It is required.
- **Credit** (optional): for example `Photo: Jane Doe`.
- **The image itself**, in one of two ways:
  - `image_url`: a public `https://` link. **Use this for large files.**
  - `image_base64`: the image bytes encoded as base64. Keep it under about 3 MB.

Common formats (JPEG, PNG, WebP, GIF, and AVIF/HEIF/TIFF) are accepted. Images can be up to 12 MB. Send exactly one of `image_url` or `image_base64`.

Logos can also be SVG.

Images in your brand library can be reused. To use an existing image, pass its `image_uuid` instead of uploading a new one.

## Step 5: Upload your Share List (optional)

The Share List is the group of people who receive each new press release and are invited to share it. To add people:

- Send up to 100 people per upload, as `members` (email, first name, last name) or as `csv` (`email,first_name,last_name` per line).
- You must set `confirm_consent: true`. This confirms that everyone you upload has agreed to receive Share List emails.
- **New members are sent a welcome email** when they are added.

To remove people, use `remove_share_list_members`. Removed people are no longer emailed. Media lists are not part of this tool.

## Step 6: Create and submit a press release

A typical workflow:

1. **Look up your brand:** `list_brands`
2. **Get the categories and regions:** `list_taxonomy` with `kind: "categories"` or `kind: "regions"`
3. **Create the draft:** `create_press_release`
   - Required: `brand_uuid`, `title` (up to 180 characters), `abstract`, `body` (HTML), `location` (for example `Austin, TX`)
   - Optional: `pullquote`, `contact_uuid`, `category_ids` (the first one is the primary category), `region_ids`, `video_url`, `release_at`, `timezone`
   - The brand must be fully set up, and you need at least one credit available. Otherwise the draft is refused.
4. **Attach images:** `attach_release_image` for news images and `set_release_social_image` for the social image
5. **Check readiness:** `get_press_release` lists anything still missing and any recent notes from our editors
6. **Submit:** `submit_press_release`
   - Optional: `release_at` (ISO 8601, for example `2026-12-15T14:00:00Z`) and `timezone` (for example `America/Chicago`). Leave them out to publish when approved.

Submitting is final from the assistant's side. A release can be submitted only once, and only when it is a manually created draft that is not already in review or on hold.

### Credits

- Each submitted release uses one credit.
- Check your balance with `get_credits`.
- If there are no credits, the submission is refused and the release stays a draft.
- Drafts do not use credits.

### Editor feedback

If an editor returns a release, it goes back to draft. Ask your assistant to run `get_press_release` to read the editor's notes, make the changes, and submit again.

## Tool reference

| Tool | Permission | Purpose |
|---|---|---|
| `list_brands` | `brands:read` | List the brands your key can reach |
| `get_brand` | `brands:read` | Full profile and readiness checklist |
| `create_brand` | `brands:write` | Create a brand (unrestricted keys only) |
| `update_brand` | `brands:write` | Edit profile, newsroom and social links |
| `get_credits` | `brands:read` | Press release credit balance |
| `list_contacts` | `brands:read` | PR contacts |
| `add_contact` | `brands:write` | Add a PR contact |
| `update_contact` | `brands:write` | Edit a PR contact or make it primary |
| `delete_contact` | `brands:write` | Remove a PR contact |
| `upload_brand_logo` | `assets:write` | Replace the brand logo |
| `upload_brand_image` | `assets:write` | Add a news or social image to the library |
| `list_brand_images` | `brands:read` | Browse the image library |
| `update_brand_image` | `assets:write` | Change an image's alt text or credit |
| `delete_brand_image` | `assets:write` | Delete a library image (not allowed while it is used by a release) |
| `get_share_list` | `brands:read` | View Share List members and welcome message |
| `upload_share_list` | `sharelist:write` | Add Share List members (sends welcome emails) |
| `remove_share_list_members` | `sharelist:write` | Remove members |
| `set_share_list_message` | `sharelist:write` | Set the invitation message |
| `list_taxonomy` | `releases:read` | Categories and regions, with ids |
| `create_press_release` | `releases:write` | Create a draft (needs a credit available) |
| `update_press_release` | `releases:write` | Edit a draft |
| `get_press_release` | `releases:read` | View a release, its images, notes and readiness |
| `list_press_releases` | `releases:read` | List releases, optionally by brand or status |
| `attach_release_image` | `releases:write` | Add a news image to a draft (up to 20) |
| `remove_release_image` | `releases:write` | Remove an image from a draft |
| `set_release_social_image` | `releases:write` | Set the social image for a draft |
| `submit_press_release` | `releases:submit` | Send to the editorial queue (uses a credit, skips stakeholder approval) |
| `get_press_release_analytics` | `analytics:read` | Views, shares, pickups, AI visibility, timeline and placement links for one distributed release |
| `get_brand_analytics` | `analytics:read` | Totals and per-release metrics across up to 12 of a brand's releases, with date filters and comparisons by day, time, month, length, style and more |

## Troubleshooting

| Problem | What to do |
|---|---|
| Assistant reports "Missing or malformed API key" | Check that the header is `Authorization: Bearer nw_mcp_...` with no extra characters. |
| Assistant reports the key is invalid, expired or revoked | Create a new key in MCP Access and update your assistant's configuration. |
| Access is refused for the account | Confirm Agency Features are on and MCP access is enabled. Contact your Newsworthy contact if not. |
| A tool is missing from the assistant | The key doesn't have the permission for it. Create a new key with the right permissions. |
| Sign-in page says the request can't be used | Remove the connector in the app and add it again with the exact server URL. |
| Sign-in page says MCP access isn't available | Turn on Agency Features in Profile, and ask your Newsworthy contact to enable MCP access. |
| A connected app stopped working | Its connection expired or was disconnected. Reconnect it in the app and sign in again. |
| A connected app is missing tools | You didn't allow that permission. Reconnect the app and tick it on the sign-in page. |
| Brand not found | The key may be limited to other brands. Check the key's brand limit, or use `list_brands` to see what the key can reach. |
| Submission refused: no credits | Check `get_credits`. Ask your Newsworthy contact about adding credits. |
| Submission refused: missing items | Run `get_press_release` to see the missing items, then fix them and try again. |
| Image upload fails | Check the format and size (12 MB max), and use `image_url` for larger files. |

If something else goes wrong, tell your assistant the tool name and the message it returned, and contact Newsworthy support.

## Security tips

- Create one key per assistant or project, and give each key only the permissions it needs.
- Revoke keys you no longer use.
- Keys expire automatically. Set the shortest expiry that works for you.
- Every tool call is recorded in our audit log. If you have questions about what an assistant did, contact Newsworthy support.
