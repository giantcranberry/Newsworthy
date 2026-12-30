# Setting Up a User for the Newsworthy MCP

This covers what a user needs to do before connecting an AI assistant to Newsworthy.

MCP access is on for every account by default. Nothing is needed from an admin unless it has been switched off for the account.

## Step 1 (only if MCP was switched off): An admin turns MCP back on

1. Go to **Admin → Users** and open the user.
2. Find the **MCP Access** card.
3. Click **Enable MCP**.

The card should show MCP as **Active**. Admins can also use this card to switch MCP off for an account.

## Step 2: The user creates a key

1. Open **MCP Access** (`/settings/mcp`).
2. Click **Create MCP Key**.
3. Choose:
   - a name that says where the key will be used
   - the permissions the assistant needs (start with the fewest)
   - an optional brand limit
   - an expiry (30, 90, 180 or 365 days)
4. Click **Create Key** and copy it right away. **It is shown only once.**

## Step 3: The user connects their assistant

The server address is:

```
https://app.newsworthyai.com/api/mcp
```

Every request needs the header `Authorization: Bearer nw_mcp_YOUR_KEY`.

For Claude Code, Cursor and other clients, see [mcp-client-guide.md](./mcp-client-guide.md).

## Step 4: Test the connection

Ask the assistant: **"List my Newsworthy brands."**

If it returns the user's brands, the setup is complete.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| `/settings/mcp` says the account isn't eligible | An admin switched MCP off for the account, or the account is inactive. |
| Key creation fails | Same as above. The page shows which requirement is missing. |
| "Missing or malformed API key" | The header is missing or has a typo. It must be `Bearer nw_mcp_...`. |
| "Invalid, expired or revoked" | The key has expired or been revoked. Create a new one. |
| A tool is missing from the assistant | The key lacks that permission. Create a new key with it. |
| Brand not found | The key is limited to other brands. |
