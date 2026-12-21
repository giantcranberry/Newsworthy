# Newsworthy A2A & MCP Integration Guide

## What is A2A?

[Agent-to-Agent (A2A)](https://a2a-protocol.org/) is an open protocol by Google (now under the Linux Foundation) that lets AI agents discover and communicate with each other over HTTP using JSON-RPC 2.0.

## What is MCP?

[Model Context Protocol (MCP)](https://modelcontextprotocol.io/) is Anthropic's open protocol that lets AI models call external tools and access data sources. Think of it as giving an LLM a set of callable functions.

**A2A = agent-to-agent communication. MCP = model-to-tool communication.**

---

## Newsworthy A2A (Already Implemented)

### Discovery

Every A2A agent publishes an **Agent Card** at a well-known URL. Newsworthy's is:

```
GET https://www.newsworthy.ai/.well-known/agent-card.json
```

This returns a JSON document describing Newsworthy's capabilities, skills, and authentication requirements. Any A2A-compatible agent can discover Newsworthy by fetching this URL.

### Endpoint

All A2A communication goes through a single JSON-RPC 2.0 endpoint:

```
POST https://www.newsworthy.ai/api/a2a
Content-Type: application/json
```

### Available Skills

#### Public (no auth required)

| Skill             | Description                                                        |
| ----------------- | ------------------------------------------------------------------ |
| `search_releases` | Search published press releases by keyword, category, region, date |
| `search_brands`   | Find companies with published releases                             |
| `get_release`     | Fetch full release content by UUID                                 |
| `analyze_release` | AI-powered SEO/readability analysis                                |

#### Authenticated (requires API key)

| Skill            | Description                          |
| ---------------- | ------------------------------------ |
| `create_brand`   | Create a new company                 |
| `update_brand`   | Modify company info                  |
| `list_brands`    | List your brands                     |
| `create_release` | Draft a new press release (1 credit) |
| `update_release` | Update a draft release               |
| `delete_release` | Delete a release                     |
| `submit_release` | Submit for editorial review          |
| `list_releases`  | List your releases                   |

### Authentication

1. Go to **Settings > API Keys** in the Newsworthy dashboard
2. Create an API key (scoped to a specific brand)
3. Use the key as a Bearer token:

```bash
curl -X POST https://www.newsworthy.ai/api/a2a \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer nw_a2a_your_key_here" \
  -d '{...}'
```

Key format: `nw_a2a_` followed by 32 hex characters. The full key is shown only once at creation.

### Quick Start: Search Releases

```bash
curl -X POST https://www.newsworthy.ai/api/a2a \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": "1",
    "method": "message/send",
    "params": {
      "message": {
        "role": "user",
        "parts": [{ "type": "text", "text": "Search for AI press releases" }]
      },
      "metadata": {
        "skillId": "search_releases"
      }
    }
  }'
```

### Quick Start: Create a Release (Authenticated)

```bash
curl -X POST https://www.newsworthy.ai/api/a2a \
  -H "Content-Type: application/json" \
  -H "Authorization: Bearer nw_a2a_your_key_here" \
  -d '{
    "jsonrpc": "2.0",
    "id": "2",
    "method": "message/send",
    "params": {
      "message": {
        "role": "user",
        "parts": [{
          "type": "data",
          "data": {
            "title": "Acme Corp Launches New Product",
            "abstract": "Acme Corp today announced...",
            "body": "<p>Full press release body in HTML...</p>"
          }
        }]
      },
      "metadata": {
        "skillId": "create_release"
      }
    }
  }'
```

### Streaming

Use `message/stream` instead of `message/send` to receive Server-Sent Events:

```bash
curl -N -X POST https://www.newsworthy.ai/api/a2a \
  -H "Content-Type: application/json" \
  -d '{
    "jsonrpc": "2.0",
    "id": "3",
    "method": "message/stream",
    "params": {
      "message": {
        "role": "user",
        "parts": [{ "type": "text", "text": "Analyze release abc-123" }]
      },
      "metadata": { "skillId": "analyze_release" }
    }
  }'
```

### Rate Limits

| Type            | Limit                        |
| --------------- | ---------------------------- |
| Unauthenticated | 60 requests/min per IP       |
| Authenticated   | 120 requests/min per API key |

---

## MCP Server

Newsworthy exposes a real MCP server (Streamable HTTP, stateless JSON replies) for agencies.

### Who can use it

All three must be true on every request:

1. **Agency Features** are on for the account (`users.isAgency`).
2. An **admin has enabled MCP** for the account (Admin → Users → user → "MCP Access", stored in `mcp_account_access`).
3. The request carries a valid, unexpired, unrevoked **MCP API key** (`nw_mcp_...`).

Keys are created at `/settings/mcp` (real session only; no impersonation). Each key has scopes, an optional brand allow-list and an expiry. The full key is shown once; only a SHA-256 hash is stored. Admins can revoke all of a user's keys.

### Endpoint

`POST /api/mcp` with `Authorization: Bearer nw_mcp_...`

```json
{ "mcpServers": { "newsworthy": { "url": "https://app.newsworthyai.com/api/mcp", "headers": { "Authorization": "Bearer nw_mcp_YOUR_KEY" } } } }
```

### Scopes

| Scope | Allows |
|---|---|
| `brands:read` | View brands, contacts, images, share list, credits |
| `brands:write` | Create/edit brands, newsroom settings, PR contacts |
| `assets:write` | Upload logo, news and social images; edit/delete them |
| `sharelist:write` | Upload, edit and remove Share List members |
| `releases:read` | View releases and readiness |
| `releases:write` | Create/edit drafts, attach images |
| `releases:submit` | Submit to the editorial queue (uses a PR credit) |
| `analytics:read` | Performance analytics for distributed releases and brands (always granted to every key and connection) |

Only tools within the key's scopes are listed. `create_brand` additionally requires a key without a brand allow-list.

### Tools

- **Brands:** `list_brands`, `get_brand`, `create_brand`, `update_brand`, `get_credits`
- **Contacts:** `list_contacts`, `add_contact`, `update_contact`, `delete_contact`
- **Images:** `upload_brand_logo`, `upload_brand_image` (news|social), `list_brand_images`, `update_brand_image`, `delete_brand_image`
- **Share list:** `get_share_list`, `upload_share_list`, `remove_share_list_members`, `set_share_list_message`
- **Releases:** `list_taxonomy`, `create_press_release`, `update_press_release`, `get_press_release`, `list_press_releases`, `attach_release_image`, `remove_release_image`, `set_release_social_image`, `submit_press_release`

Images are supplied as `image_base64` or a public https `image_url` (SSRF-guarded; 12 MB max). Prefer `image_url` for large files.

### Credits and submission

`create_press_release` requires a fully set-up brand and an available credit. `submit_press_release` re-checks readiness and atomically charges one credit (brand-level first, then account-level), sets status to `review` and adds it to the editorial queue. **Stakeholder approval is bypassed**, and an editor note records that the release came in via MCP. Insufficient credits means the release stays a draft.

### Setup

Run `apps/dashboard/drizzle/manual/2026-12-07-mcp-access.sql` (adds `mcp_account_access`, `mcp_api_keys`, `mcp_audit_log`; no existing tables are changed).

Key files: `apps/dashboard/src/app/api/mcp/route.ts`, `src/lib/mcp/` (auth, server, tools), `src/lib/pr-submit.ts`.

### How A2A and MCP Relate

```
┌─────────────┐    MCP     ┌──────────────┐    A2A     ┌─────────────┐
│  Claude /    │ ────────── │  Your Agent  │ ────────── │ Newsworthy  │
│  LLM        │  (tools)   │  (client)    │  (tasks)   │  (server)   │
└─────────────┘            └──────────────┘            └─────────────┘
```

- **MCP** connects an LLM to your agent (gives the model tools to call)
- **A2A** connects your agent to Newsworthy (agent-to-agent task execution)

You can build an MCP server that wraps Newsworthy's A2A endpoint, giving any MCP-compatible LLM (Claude, etc.) direct access to press release management.

### Using the TypeScript A2A Client

Newsworthy includes a built-in client at `apps/dashboard/src/lib/a2a/client.ts`:

```typescript
import { A2AClient } from '@/lib/a2a/client';

const client = new A2AClient('https://www.newsworthy.ai/api/a2a');

// Discover capabilities
const agentCard = await client.discoverAgent('https://www.newsworthy.ai');

// Search releases
const result = await client.sendMessage({
  message: {
    role: 'user',
    parts: [{ type: 'text', text: 'Search for technology releases' }]
  },
  metadata: { skillId: 'search_releases' }
});

// Authenticated: create a release
const result = await client.sendMessage(
  {
    message: {
      role: 'user',
      parts: [{
        type: 'data',
        data: { title: 'My Release', abstract: '...', body: '<p>...</p>' }
      }]
    },
    metadata: { skillId: 'create_release' }
  },
  'nw_a2a_your_key_here'
);
```

---

## Key Files

| File                                                          | Purpose                          |
| ------------------------------------------------------------- | -------------------------------- |
| `apps/dashboard/src/app/.well-known/agent-card.json/route.ts` | Agent Card endpoint              |
| `apps/dashboard/src/app/api/a2a/route.ts`                     | Main A2A JSON-RPC handler        |
| `apps/dashboard/src/lib/a2a/auth.ts`                          | API key authentication           |
| `apps/dashboard/src/lib/a2a/types.ts`                         | TypeScript type definitions      |
| `apps/dashboard/src/lib/a2a/client.ts`                        | A2A client library               |
| `apps/dashboard/src/lib/a2a/rate-limit.ts`                    | Rate limiting                    |
| `apps/dashboard/src/lib/a2a/task-manager.ts`                  | Task state management            |
| `apps/dashboard/src/lib/a2a/skills/*.ts`                      | Skill implementations (12 files) |
| `apps/dashboard/src/app/api/a2a/keys/route.ts`                | API key CRUD                     |
| `apps/dashboard/src/app/(dashboard)/settings/api-keys/`       | API key management UI            |
| `apps/dashboard/src/app/(dashboard)/admin/a2a/`               | Admin dashboard & tester         |
| `packages/db/src/schema/a2a-api-keys.ts`                      | Database schema for API keys     |

## Further Reading

- [A2A Protocol Spec](https://a2a-protocol.org/latest/specification/)
- [MCP Specification](https://modelcontextprotocol.io/)
- [Newsworthy A2A Technical Docs](./a2a.md)
