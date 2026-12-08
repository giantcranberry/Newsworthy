# Setting Up a User for the Newsworthy MCP

This covers what a user and an admin each need to do before the user can connect an AI assistant to Newsworthy.

Both steps are required. The user cannot connect until both are done.

## Step 1: The user turns on Agency Features

1. Open **Profile** (`/profile`).
2. In the amber **Agency Features** card, turn on **Enable Agency Features**.
3. Save.

## Step 2: An admin enables MCP for the user

1. Go to **Admin → Users** and open the user.
2. Find the **MCP Access** card.
3. Click **Enable**.

The card should show Agency Features as **On** and MCP as enabled.

## Step 3: The user creates a key

1. Open **MCP Access** (`/settings/mcp`).
2. Click **Create MCP Key**.
3. Choose:
   - a name that says where the key will be used
   - the permissions the assistant needs (start with the fewest)
   - an optional brand limit
   - an expiry (30, 90, 180 or 365 days)
4. Click **Create Key** and copy it right away. **It is shown only once.**

## Step 4: The user connects their assistant

The server address is:

```
https://app.newsworthyai.com/api/mcp
```

Every request needs the header `Authorization: Bearer nw_mcp_YOUR_KEY`.

For Claude Code, Cursor and other clients, see [mcp-client-guide.md](./mcp-client-guide.md).

## Step 5: Test the connection

Ask the assistant: **"List my Newsworthy brands."**

If it returns the user's brands, the setup is complete.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `/settings/mcp` says the account isn't eligible | Agency Features is off, or the admin hasn't enabled MCP. |
| Key creation fails | Same as above. The page shows which requirement is missing. |
| "Missing or malformed API key" | The header is missing or has a typo. It must be `Bearer nw_mcp_...`. |
| "Invalid, expired or revoked" | The key has expired or been revoked. Create a new one. |
| A tool is missing from the assistant | The key lacks that permission. Create a new key with it. |
| Brand not found | The key is limited to other brands. |
