import type { ReactNode } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { MCP_SCOPES, type McpScope } from '@/lib/mcp/scopes'
import { brandTools } from '@/lib/mcp/tools/brands'
import { assetTools } from '@/lib/mcp/tools/assets'
import { shareListTools } from '@/lib/mcp/tools/sharelist'
import { MAX_RELEASE_IMAGES, releaseTools } from '@/lib/mcp/tools/releases'
import type { McpTool } from '@/lib/mcp/tools/define'
import { SERVER_INFO, SUPPORTED_PROTOCOL_VERSIONS, inputSchemaFor } from '@/lib/mcp/server'
import { MAX_IMAGE_BYTES } from '@/lib/mcp/images'
import { MAX_SHARE_LIST_BATCH } from '@/lib/share-list'
import { MAX_ACTIVE_OAUTH_CONNECTIONS } from '@/lib/mcp/oauth/config'
import {
  MCP_DEFAULT_EXPIRY_DAYS,
  MCP_IP_LIMIT_PER_MIN,
  MCP_KEY_LIMIT_PER_MIN,
  MCP_MAX_ACTIVE_KEYS,
  MCP_MAX_BATCH,
  MCP_MAX_BODY_BYTES,
  MCP_MAX_EXPIRY_DAYS,
} from '@/lib/mcp/limits'

// Complete MCP documentation, rendered on the key-management page. The tool
// reference is generated from the tool definitions and the same JSON Schemas
// sent to clients in tools/list, so it cannot drift from what the server does.

const TOOL_GROUPS: { title: string; tools: McpTool[] }[] = [
  { title: 'Brands and PR contacts', tools: brandTools },
  { title: 'Logos and images', tools: assetTools },
  { title: 'Share List', tools: shareListTools },
  { title: 'Press releases', tools: releaseTools },
]

const ALL_TOOLS = TOOL_GROUPS.flatMap((g) => g.tools)
const MB = (bytes: number) => `${Math.round(bytes / 1024 / 1024)} MB`

// ── layout helpers ──

function Section({ id, title, description, children }: { id: string; title: string; description?: string; children: ReactNode }) {
  return (
    <Card id={id} className="scroll-mt-20">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </CardHeader>
      <CardContent className="space-y-3 text-sm text-gray-700 dark:text-gray-300">{children}</CardContent>
    </Card>
  )
}

function Code({ children }: { children: ReactNode }) {
  return <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1 py-0.5 rounded">{children}</code>
}

function Pre({ children }: { children: string }) {
  return <pre className="p-3 bg-gray-100 dark:bg-gray-800 rounded text-xs overflow-x-auto">{children}</pre>
}

function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs border-collapse">
        <thead>
          <tr className="border-b border-gray-200 dark:border-gray-800">
            {head.map((h) => (
              <th key={h} className="py-2 pr-4 font-semibold text-gray-900 dark:text-gray-100">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className="border-b border-gray-100 dark:border-gray-800/60 align-top">
              {r.map((c, j) => (
                <td key={j} className="py-2 pr-4">{c}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// ── tool argument rendering (from JSON Schema) ──

interface JsonSchema {
  type?: string | string[]
  enum?: unknown[]
  const?: unknown
  description?: string
  minLength?: number
  maxLength?: number
  minimum?: number
  exclusiveMinimum?: number
  maximum?: number
  minItems?: number
  maxItems?: number
  items?: JsonSchema
  properties?: Record<string, JsonSchema>
  required?: string[]
  anyOf?: JsonSchema[]
}

function typeLabel(s: JsonSchema): string {
  if (s.const !== undefined) return `${JSON.stringify(s.const)} (literal)`
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(' | ')
  if (s.anyOf) return s.anyOf.map(typeLabel).join(' | ')
  if (s.type === 'array') {
    const item = s.items ?? {}
    if (item.type === 'object' && item.properties) {
      return `array of { ${Object.keys(item.properties).join(', ')} }`
    }
    return `array of ${typeLabel(item)}`
  }
  return Array.isArray(s.type) ? s.type.join(' | ') : s.type ?? 'any'
}

function limitsLabel(s: JsonSchema): string {
  const out: string[] = []
  if (s.minLength === 1) out.push('not empty')
  else if (s.minLength !== undefined && s.minLength > 1) out.push(`min ${s.minLength} chars`)
  if (s.maxLength !== undefined) out.push(`max ${s.maxLength.toLocaleString()} chars`)
  if (s.minimum !== undefined) out.push(`≥ ${s.minimum}`)
  if (s.exclusiveMinimum !== undefined) out.push(`> ${s.exclusiveMinimum}`)
  // Integer schemas carry the JS safe-integer bound; it isn't a real limit.
  if (s.maximum !== undefined && s.maximum < Number.MAX_SAFE_INTEGER) out.push(`≤ ${s.maximum.toLocaleString()}`)
  if (s.minItems !== undefined && s.minItems > 0) out.push(`min ${s.minItems} items`)
  if (s.maxItems !== undefined) out.push(`max ${s.maxItems} items`)
  if (s.type === 'array' && s.items) {
    const inner = limitsLabel(s.items)
    if (inner) out.push(`each: ${inner}`)
  }
  return out.join(', ')
}

function ToolArguments({ tool }: { tool: McpTool }) {
  const schema = inputSchemaFor(tool) as JsonSchema
  const props = Object.entries(schema.properties ?? {})
  if (props.length === 0) return <p className="text-xs text-gray-500 dark:text-gray-400">No arguments.</p>
  const required = new Set(schema.required ?? [])
  return (
    <Table
      head={['Argument', 'Type', 'Required', 'Limits', 'Notes']}
      rows={props.map(([name, p]) => [
        <Code key="n">{name}</Code>,
        <span key="t" className="font-mono">{typeLabel(p)}</span>,
        required.has(name) ? 'Yes' : 'No',
        limitsLabel(p) || '—',
        p.description ?? '',
      ])}
    />
  )
}

function ToolEntry({ tool }: { tool: McpTool }) {
  return (
    <details id={`tool-${tool.name}`} className="group border border-gray-200 dark:border-gray-800 rounded-lg scroll-mt-20">
      <summary className="cursor-pointer list-none p-3 flex flex-wrap items-center gap-2">
        <span className="text-gray-400 group-open:rotate-90 transition-transform">▸</span>
        <Code>{tool.name}</Code>
        <span className="text-gray-900 dark:text-gray-100">{tool.title}</span>
        <Badge variant="secondary" className="text-xs ml-auto">{tool.scope}</Badge>
        {tool.readOnly && <Badge variant="outline" className="text-xs">read-only</Badge>}
        {tool.destructive && <Badge variant="outline" className="text-xs text-red-600 dark:text-red-400">destructive</Badge>}
      </summary>
      <div className="px-3 pb-3 space-y-3">
        <p>{tool.description}</p>
        <ToolArguments tool={tool} />
      </div>
    </details>
  )
}

// ── page ──

const TOC = [
  ['overview', 'Overview'],
  ['requirements', 'Requirements'],
  ['keys', 'Managing keys'],
  ['connect', 'Connecting a client'],
  ['permissions', 'Permissions'],
  ['workflow', 'Typical workflow'],
  ['images', 'Images'],
  ['share-list', 'Share List'],
  ['releases', 'Press releases and credits'],
  ['tools', 'Tool reference'],
  ['protocol', 'Protocol and limits'],
  ['errors', 'Errors'],
  ['troubleshooting', 'Troubleshooting'],
  ['security', 'Security'],
] as const

export function McpDocs({ endpoint }: { endpoint: string }) {
  const toolsByScope = (scope: McpScope) => ALL_TOOLS.filter((t) => t.scope === scope).map((t) => t.name)

  const claudeCode = `claude mcp add --transport http newsworthy ${endpoint} \\
  --header "Authorization: Bearer nw_mcp_YOUR_KEY"`
  const remoteJson = JSON.stringify(
    { mcpServers: { newsworthy: { url: endpoint, headers: { Authorization: 'Bearer nw_mcp_YOUR_KEY' } } } },
    null,
    2,
  )
  const bridgeJson = JSON.stringify(
    {
      mcpServers: {
        newsworthy: {
          command: 'npx',
          args: ['mcp-remote', endpoint, '--header', 'Authorization: Bearer nw_mcp_YOUR_KEY'],
        },
      },
    },
    null,
    2,
  )
  const openaiExample = `curl https://api.openai.com/v1/responses \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $OPENAI_API_KEY" \\
  -d '{
    "model": "YOUR_OPENAI_MODEL",
    "tools": [{
      "type": "mcp",
      "server_label": "newsworthy",
      "server_url": "${endpoint}",
      "authorization": "nw_mcp_YOUR_KEY",
      "require_approval": "always"
    }],
    "input": "List my Newsworthy brands."
  }'`
  const xaiExample = `curl https://api.grok.com/v1/responses \\
  -H "Content-Type: application/json" \\
  -H "Authorization: Bearer $XAI_API_KEY" \\
  -d '{
    "model": "YOUR_GROK_MODEL",
    "tools": [{
      "type": "mcp",
      "server_label": "newsworthy",
      "server_url": "${endpoint}",
      "authorization": "nw_mcp_YOUR_KEY"
    }],
    "input": [{"role": "user", "content": "List my Newsworthy brands."}]
  }'`
  const curlTest = `curl -s ${endpoint} \\
  -H "Authorization: Bearer nw_mcp_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_brands","arguments":{}}}'`

  return (
    <div className="space-y-6">
      <div className="pt-4 border-t border-gray-200 dark:border-gray-800">
        <h2 className="text-xl font-bold text-gray-900 dark:text-gray-100">Documentation</h2>
        <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">
          Everything you need to set up, connect and use the Newsworthy MCP server. The tool reference below is generated from the
          live server, so it always matches what your assistant sees.
        </p>
        <nav aria-label="Documentation contents" className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm">
          {TOC.map(([id, label]) => (
            <a key={id} href={`#${id}`} className="text-blue-600 dark:text-blue-400 hover:underline">
              {label}
            </a>
          ))}
        </nav>
      </div>

      <Section id="overview" title="Overview">
        <p>
          The Newsworthy MCP server lets an AI assistant (Claude, ChatGPT, Cursor or your own agent) work in your account over the Model
          Context Protocol. With it, an assistant can:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Create and update brand profiles, newsroom settings and PR contacts</li>
          <li>Upload brand logos, news images and social images</li>
          <li>View and update a brand&apos;s Share List</li>
          <li>Draft press releases, attach images and check what is still missing</li>
          <li>Submit press releases to the Newsworthy editorial queue</li>
        </ul>
        <p className="text-amber-700 dark:text-amber-400">
          Releases submitted through MCP go straight to Newsworthy editors and skip stakeholder approval. Each submission uses one press
          release credit.
        </p>
      </Section>

      <Section id="requirements" title="Requirements">
        <p>All three are required, and all are re-checked on every request:</p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>
            <strong>Agency Features</strong> are on for your account. Turn them on in{' '}
            <a href="/profile" className="text-blue-600 dark:text-blue-400 hover:underline">Profile</a>.
          </li>
          <li>
            <strong>MCP access is enabled</strong> for your account by a Newsworthy administrator. If this page says it is not enabled,
            contact your Newsworthy representative.
          </li>
          <li>
            <strong>An active MCP key</strong>, created on this page.
          </li>
        </ol>
        <p>
          If Agency Features are turned off or an administrator disables MCP access, every key on the account stops working immediately.
          The keys are not deleted and work again once access is restored, unless they have expired or been revoked.
        </p>
      </Section>

      <Section id="keys" title="Managing keys">
        <p className="font-medium text-gray-900 dark:text-gray-100">Create a key</p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>Click <strong>Create MCP Key</strong>.</li>
          <li>Name it after where it will be used, for example <Code>Claude - drafting agent</Code> (up to 100 characters).</li>
          <li>Choose its permissions. Give it only what the assistant needs; see <a href="#permissions" className="text-blue-600 dark:text-blue-400 hover:underline">Permissions</a>.</li>
          <li>
            Optionally tick <strong>Limit to specific brands</strong>. A limited key can only reach the brands you select (you must be a
            brand admin of each). A key without a limit reaches every brand in your account, including brands added later, and only
            unlimited keys can create brands.
          </li>
          <li>Choose an expiry: 30, 90, 180 or 365 days.</li>
          <li>
            Click <strong>Create Key</strong> and copy the key. <strong>It is shown only once</strong>; Newsworthy stores only a hash of it
            and cannot show it again.
          </li>
        </ol>
        <p className="font-medium text-gray-900 dark:text-gray-100">Key details</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Keys look like <Code>nw_mcp_</Code> followed by 48 hexadecimal characters. The list shows the first 16 characters so you can tell keys apart.</li>
          <li>An account can have up to {MCP_MAX_ACTIVE_KEYS} active keys. Revoke one to make room for another.</li>
          <li>Keys expire after the period you chose ({MCP_DEFAULT_EXPIRY_DAYS} days by default, {MCP_MAX_EXPIRY_DAYS} at most). To keep an assistant connected, create a new key before the old one expires and update the assistant.</li>
          <li>A key&apos;s name, permissions, brand limit and expiry cannot be changed after it is created. Create a new key instead.</li>
          <li><strong>Last used</strong> shows the last time the key made a request.</li>
          <li>Keys created here act as your user account. What a key can do with a brand also depends on your own role on that brand.</li>
        </ul>
        <p className="font-medium text-gray-900 dark:text-gray-100">Connected apps</p>
        <p>
          Apps you connect by signing in with Newsworthy are listed under <strong>Connected apps</strong>, with their permissions, brands,
          last use and expiry. They don&apos;t count toward the key limit (an account can have up to {MAX_ACTIVE_OAUTH_CONNECTIONS} connected
          apps), and connecting the same app again replaces its earlier connection. Click the disconnect icon to cut an app off immediately.
        </p>
        <p className="font-medium text-gray-900 dark:text-gray-100">Revoke a key</p>
        <p>
          Click the trash icon next to the key and confirm. Revoking takes effect immediately and cannot be undone; the key moves to{' '}
          <strong>Revoked Keys</strong>.
        </p>
      </Section>

      <Section id="connect" title="Connecting a client" description={`Remote MCP server, Streamable HTTP transport, at ${endpoint}`}>
        <p>There are two ways to connect:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <strong>Sign in with Newsworthy</strong> (OAuth), for chat apps such as ChatGPT, Claude and Grok. You add the server URL in the
            app, sign in, and choose what the app may do. No key is needed; the app appears under <strong>Connected apps</strong> on this page.
          </li>
          <li>
            <strong>An MCP key</strong>, for Claude Code, Cursor, scripts and your own agents. Send it in the <Code>Authorization</Code>{' '}
            header as <Code>Bearer nw_mcp_YOUR_KEY</Code> (the bare key is also accepted).
          </li>
        </ul>

        <p className="font-medium text-gray-900 dark:text-gray-100">Chat apps: sign in with Newsworthy</p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>In the app, add a custom MCP connector with the server URL <Code>{endpoint}</Code>.</li>
          <li>When the app sends you to Newsworthy, sign in (if you aren&apos;t already).</li>
          <li>
            Check the app name and where you&apos;ll be sent back to, then choose its permissions, an optional brand limit and how long it stays
            connected. Click <strong>Allow</strong>.
          </li>
        </ol>
        <p>
          Apps start with every permission except <Code>releases:submit</Code> selected unless they ask for specific ones. You can untick
          anything before allowing. To cut an app off, disconnect it under <strong>Connected apps</strong> on this page.
        </p>

        <p className="font-medium text-gray-900 dark:text-gray-100">Claude (claude.ai chat, the Claude desktop app and mobile)</p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>
            <strong>Individual plans:</strong> open{' '}
            <a href="https://claude.ai/customize/connectors" className="text-blue-600 dark:text-blue-400 hover:underline" target="_blank" rel="noopener noreferrer">Connectors</a>, click <strong>Add</strong>, then{' '}
            <strong>Add custom connector</strong>. <strong>Team and Enterprise:</strong> an Owner opens{' '}
            <strong>Organization settings → Connectors</strong>, clicks <strong>Add</strong> and picks the custom (Web) option.
          </li>
          <li>Enter a name (for example <Code>Newsworthy</Code>) and the server URL <Code>{endpoint}</Code>, then click <strong>Add</strong>.</li>
          <li>Click <strong>Connect</strong> and sign in to Newsworthy. On Team and Enterprise plans, each member connects and signs in with their own Newsworthy account.</li>
        </ol>
        <p>
          Custom connectors are available on Free, Pro, Max, Ultra, Team and Enterprise plans (Free allows one). See{' '}
          <a href="https://claude.com/docs/connectors/custom/remote-mcp" className="text-blue-600 dark:text-blue-400 hover:underline" target="_blank" rel="noopener noreferrer">Claude&apos;s connector guide</a>. To use an MCP key
          instead, choose <strong>No sign-in</strong> and add a <strong>Request header</strong> <Code>authorization</Code> with the value{' '}
          <Code>Bearer nw_mcp_YOUR_KEY</Code>; on Team and Enterprise plans that key is then shared by the whole organization.
        </p>

        <p className="font-medium text-gray-900 dark:text-gray-100">ChatGPT</p>
        <p>
          Add Newsworthy as a custom MCP connector (app) in ChatGPT&apos;s settings, with the server URL above and <strong>OAuth</strong> as the
          authentication, then sign in when ChatGPT asks. Custom connectors depend on your ChatGPT plan and, for business workspaces, on
          what your workspace admin allows.
        </p>

        <p className="font-medium text-gray-900 dark:text-gray-100">Grok</p>
        <p>
          Open <a href="https://grok.com/connectors" className="text-blue-600 dark:text-blue-400 hover:underline" target="_blank" rel="noopener noreferrer">grok.com/connectors</a>, add a custom connector with the server URL
          above, and sign in when Grok asks.
        </p>

        <p className="font-medium text-gray-900 dark:text-gray-100">The OpenAI and xAI APIs</p>
        <p>
          When you call models through an API rather than a chat app, pass an MCP key in the remote MCP tool&apos;s{' '}
          <Code>authorization</Code> field. It is not stored, so send it with every request. With the{' '}
          <a href="https://developers.openai.com/api/docs/guides/tools-connectors-mcp" className="text-blue-600 dark:text-blue-400 hover:underline" target="_blank" rel="noopener noreferrer">OpenAI Responses API</a>:
        </p>
        <Pre>{openaiExample}</Pre>
        <p>
          <Code>require_approval: &quot;always&quot;</Code> makes the API stop and ask your code to approve each tool call. Set it to{' '}
          <Code>&quot;never&quot;</Code> only for keys without <Code>releases:submit</Code>. Use <Code>allowed_tools</Code> to limit which
          tools the model can see. With the <a href="https://docs.grok.com/developers/tools/remote-mcp" className="text-blue-600 dark:text-blue-400 hover:underline" target="_blank" rel="noopener noreferrer">xAI API</a>:
        </p>
        <Pre>{xaiExample}</Pre>

        <p className="font-medium text-gray-900 dark:text-gray-100">Claude Code</p>
        <Pre>{claudeCode}</Pre>

        <p className="font-medium text-gray-900 dark:text-gray-100">Cursor, and other clients that take a JSON config</p>
        <p>
          Add this to <Code>~/.cursor/mcp.json</Code> (or a project&apos;s <Code>.cursor/mcp.json</Code>), or the equivalent file for
          your client:
        </p>
        <Pre>{remoteJson}</Pre>

        <p className="font-medium text-gray-900 dark:text-gray-100">Claude desktop app (without a connector) and clients that only run local servers</p>
        <p>Bridge to the remote server with <Code>mcp-remote</Code> (requires Node.js):</p>
        <Pre>{bridgeJson}</Pre>

        <p className="font-medium text-gray-900 dark:text-gray-100">Your own agent</p>
        <p>
          Any MCP client library that supports Streamable HTTP works. You can also call the server directly with JSON-RPC; see{' '}
          <a href="#protocol" className="text-blue-600 dark:text-blue-400 hover:underline">Protocol and limits</a>.
        </p>

        <p className="font-medium text-gray-900 dark:text-gray-100">Test the connection</p>
        <p>
          Ask your assistant <em>&quot;List my Newsworthy brands.&quot;</em> If it returns your brands, you&apos;re connected. Or from a
          terminal:
        </p>
        <Pre>{curlTest}</Pre>
      </Section>

      <Section id="permissions" title="Permissions">
        <p>
          Each tool needs exactly one permission. An assistant only sees the tools its key has permission for, so a key with{' '}
          <Code>releases:write</Code> but not <Code>releases:submit</Code> can draft releases but cannot send them to editors.
        </p>
        <Table
          head={['Permission', 'What it allows', 'Tools']}
          rows={(Object.entries(MCP_SCOPES) as [McpScope, string][]).map(([scope, description]) => [
            <Code key="s">{scope}</Code>,
            description,
            <span key="t" className="flex flex-wrap gap-1">
              {toolsByScope(scope).map((n) => (
                <a key={n} href={`#tool-${n}`} className="font-mono text-blue-600 dark:text-blue-400 hover:underline">{n}</a>
              ))}
            </span>,
          ])}
        />
        <p>
          New keys start with every permission except <Code>releases:submit</Code> selected. Add it only for an assistant you trust to
          spend credits and send releases to editors.
        </p>
      </Section>

      <Section id="workflow" title="Typical workflow">
        <ol className="list-decimal pl-5 space-y-1">
          <li><Code>list_brands</Code> to find the brand, or <Code>create_brand</Code> for a new one.</li>
          <li>
            Set the brand up: <Code>update_brand</Code> (website, newsroom title and description), <Code>upload_brand_logo</Code> and{' '}
            <Code>add_contact</Code>. <Code>get_brand</Code> shows what is still missing under <Code>readiness</Code>.
          </li>
          <li><Code>list_taxonomy</Code> for category and region ids.</li>
          <li><Code>create_press_release</Code> to create the draft.</li>
          <li><Code>attach_release_image</Code> for news images and <Code>set_release_social_image</Code> for the required social image.</li>
          <li><Code>get_press_release</Code> to check <Code>readiness</Code> and any editor notes.</li>
          <li><Code>submit_press_release</Code> to send it to the editorial queue.</li>
        </ol>
        <p>A brand needs all of the following before a press release can be created:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>a website</li>
          <li>a logo</li>
          <li>at least one PR contact (the first one added becomes the primary contact)</li>
          <li>a newsroom title and description</li>
        </ul>
      </Section>

      <Section id="images" title="Images">
        <p>Every upload tool takes the image in exactly one of two ways:</p>
        <ul className="list-disc pl-5 space-y-1">
          <li><Code>image_url</Code>: a public <Code>https://</Code> link the server downloads. Use this for large files. Links to private or internal addresses are refused.</li>
          <li><Code>image_base64</Code>: the image bytes as base64, raw or as a <Code>data:</Code> URI. Keep these under about 3 MB.</li>
        </ul>
        <Table
          head={['Image', 'Tool', 'Output']}
          rows={[
            ['Brand logo', <Code key="t">upload_brand_logo</Code>, 'Replaces the existing logo. Raster logos are resized to fit 400×400 and saved as PNG; SVG is also accepted.'],
            ['News image', <Code key="t">upload_brand_image</Code>, <>kind <Code>news</Code>: resized to fit 1200×800 for the brand library.</>],
            ['Social image', <Code key="t">upload_brand_image</Code>, <>kind <Code>social</Code>: exactly 1200×630. Other aspect ratios are placed on a blurred copy of the image instead of being cropped.</>],
            ['Release news image', <Code key="t">attach_release_image</Code>, `Up to ${MAX_RELEASE_IMAGES} per release, in the order attached. The first is the lead image (fits 1200×1200).`],
            ['Release social image', <Code key="t">set_release_social_image</Code>, 'Required before submission. Exactly 1200×630.'],
          ]}
        />
        <ul className="list-disc pl-5 space-y-1">
          <li>Accepted formats: JPEG, PNG, WebP, GIF, AVIF, HEIF and TIFF (and SVG for logos). The file is checked, not just its name.</li>
          <li>Maximum size: {MB(MAX_IMAGE_BYTES)}.</li>
          <li>Alt text is required for every uploaded image; a photo credit is optional.</li>
          <li>To reuse a library image, pass its <Code>image_uuid</Code> (from <Code>list_brand_images</Code>) instead of uploading it again.</li>
          <li>Images attached to a press release cannot be deleted from the library until they are removed from the release.</li>
        </ul>
      </Section>

      <Section id="share-list" title="Share List">
        <p>
          The Share List is the group of people emailed each new press release and invited to share it on social media.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <Code>upload_share_list</Code> adds up to {MAX_SHARE_LIST_BATCH} people per call, as <Code>members</Code> or as{' '}
            <Code>csv</Code> lines of <Code>email,first_name,last_name</Code>. Call it repeatedly for larger lists.
          </li>
          <li>
            You must pass <Code>confirm_consent: true</Code>, confirming that everyone uploaded has agreed to receive Share List emails.
          </li>
          <li><strong>New members are emailed the brand&apos;s welcome message straight away.</strong> Set it first with <Code>set_share_list_message</Code>.</li>
          <li>Addresses that are invalid or already on the list are not added again.</li>
          <li>
            <Code>remove_share_list_members</Code> removes people by email. People who are also media contacts stay in your contact book
            as media contacts.
          </li>
        </ul>
      </Section>

      <Section id="releases" title="Press releases and credits">
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <Code>create_press_release</Code> needs <Code>title</Code> (up to 180 characters), <Code>abstract</Code>, <Code>body</Code>{' '}
            (HTML) and <Code>location</Code> (the dateline, for example <Code>Austin, TX</Code>). The first of <Code>category_ids</Code> is
            the primary category. The PR contact defaults to the brand&apos;s primary contact.
          </li>
          <li>Scripts, iframes, forms, event handlers and <Code>javascript:</Code> links are removed from HTML before it is saved.</li>
          <li>
            Drafts can be edited while their status is <Code>start</Code>, <Code>draft</Code> or <Code>draftnxt</Code>. Once a release is
            in the editorial queue or published it can no longer be changed through MCP.
          </li>
          <li>
            To schedule, pass <Code>release_at</Code> (ISO 8601, for example <Code>2026-12-15T14:00:00Z</Code>) and a <Code>timezone</Code>{' '}
            (for example <Code>America/Chicago</Code>). Leave them out to publish when approved.
          </li>
          <li>
            Before submitting, <Code>get_press_release</Code> must show <Code>ready_to_submit: true</Code>: title, abstract, body, location,
            a PR contact, a social image, a brand logo and an available credit.
          </li>
          <li>
            Submission is final from the assistant&apos;s side. The release goes straight to editors, skips stakeholder approval, and is
            marked in its notes as submitted via MCP.
          </li>
          <li>
            If an editor returns a release, it goes back to draft. <Code>get_press_release</Code> shows the editor&apos;s notes; edit the
            draft and submit again.
          </li>
        </ul>
        <p className="font-medium text-gray-900 dark:text-gray-100">Credits</p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Creating a draft requires at least one credit to be available, but does not use it.</li>
          <li>Submitting uses one credit. If none is available, submission is refused and the release stays a draft.</li>
          <li><Code>get_credits</Code> (and <Code>get_brand</Code>) report the brand balance, the account balance and the total available to the brand.</li>
          <li>Buy credits in the dashboard under Billing. Releases with unpaid upgrades selected in the dashboard must be completed there first.</li>
        </ul>
      </Section>

      <Section
        id="tools"
        title="Tool reference"
        description={`${ALL_TOOLS.length} tools. Click a tool to see its arguments. Read-only tools never change anything; destructive tools remove data.`}
      >
        {TOOL_GROUPS.map((g) => (
          <div key={g.title} className="space-y-2">
            <p className="font-medium text-gray-900 dark:text-gray-100">{g.title}</p>
            {g.tools.map((t) => (
              <ToolEntry key={t.name} tool={t} />
            ))}
          </div>
        ))}
        <p>
          Everything is addressed by uuid (<Code>brand_uuid</Code>, <Code>release_uuid</Code>, <Code>contact_uuid</Code>,{' '}
          <Code>image_uuid</Code>); category and region ids come from <Code>list_taxonomy</Code>. In update tools, only the fields you pass
          change, and passing <Code>&quot;&quot;</Code> clears an optional field.
        </p>
      </Section>

      <Section id="protocol" title="Protocol and limits">
        <Table
          head={['Item', 'Value']}
          rows={[
            ['Endpoint', <Code key="e">POST {endpoint}</Code>],
            ['Transport', 'Streamable HTTP, stateless. Each POST carries one JSON-RPC 2.0 message (or a batch) and gets a plain JSON response. No SSE stream and no sessions; GET and DELETE return 405.'],
            ['Authentication', <span key="a">An MCP key, <Code>Authorization: Bearer nw_mcp_…</Code> (or the bare key), or an OAuth 2.1 access token from signing in with Newsworthy</span>],
            ['OAuth discovery', <span key="o">The 401 response&apos;s <Code>WWW-Authenticate</Code> header points to <Code>/.well-known/oauth-protected-resource/api/mcp</Code>. Authorization code flow with PKCE (S256), dynamic client registration and client ID metadata documents; access tokens last an hour and refresh tokens rotate.</span>],
            ['Protocol versions', SUPPORTED_PROTOCOL_VERSIONS.join(', ')],
            ['Server', `${SERVER_INFO.name} ${SERVER_INFO.version}`],
            ['Methods', <span key="m"><Code>initialize</Code>, <Code>ping</Code>, <Code>tools/list</Code>, <Code>tools/call</Code>. Notifications are accepted with HTTP 202.</span>],
            ['Batch size', `1 to ${MCP_MAX_BATCH} messages`],
            ['Request size', `${MB(MCP_MAX_BODY_BYTES)} maximum`],
            ['Rate limits', `${MCP_KEY_LIMIT_PER_MIN} requests per minute per key, and ${MCP_IP_LIMIT_PER_MIN} per minute per IP address`],
            ['Rate limit headers', <span key="r"><Code>X-RateLimit-Remaining</Code> and <Code>X-RateLimit-Reset</Code> on every response; <Code>Retry-After</Code> on 429.</span>],
            ['Tool results', <span key="t">Returned as JSON in both <Code>content</Code> (text) and <Code>structuredContent</Code>.</span>],
          ]}
        />
      </Section>

      <Section id="errors" title="Errors">
        <p className="font-medium text-gray-900 dark:text-gray-100">HTTP errors (the request was not processed)</p>
        <Table
          head={['Status', 'Meaning']}
          rows={[
            ['401', 'Missing, malformed, invalid, expired or revoked key or access token (expired access tokens: refresh and retry)'],
            ['403', 'Account not eligible: Agency Features off, MCP not enabled, or account inactive'],
            ['405', 'Method other than POST'],
            ['413', 'Request body too large'],
            ['429', 'Rate limit exceeded; wait for Retry-After seconds'],
            ['400', 'Body is not valid JSON, or a batch is empty or larger than the limit'],
          ]}
        />
        <p className="font-medium text-gray-900 dark:text-gray-100">Tool errors</p>
        <p>
          A tool that fails returns <Code>isError: true</Code> with a message that ends in a code in brackets, for example{' '}
          <Code>Brand not found [not_found]</Code>.
        </p>
        <Table
          head={['Code', 'Meaning']}
          rows={[
            ['insufficient_scope', 'The key lacks the permission this tool needs'],
            ['invalid_arguments', 'Arguments failed validation; the message lists each problem'],
            ['invalid_request', 'The request could not be carried out as given; the message says why'],
            ['not_found', 'The brand, release, contact or image does not exist or is not reachable with this key'],
            ['forbidden', 'Your role on the brand is too low, or a brand-limited key tried to create a brand'],
            ['conflict', 'Address already taken, or the item is still in use by a press release'],
            ['brand_not_ready', 'The brand is missing a website, logo, PR contact or newsroom title/description'],
            ['insufficient_credits', 'No press release credit is available'],
            ['missing_fields', 'The release is not ready to submit; the message lists what is missing'],
            ['not_editable', 'The release is already in the editorial queue or published'],
            ['already_submitted', 'The release has already been submitted'],
            ['not_supported', 'This kind of release cannot be submitted through MCP'],
            ['payment_required', 'The release has unpaid upgrades; finish them in the dashboard'],
            ['unknown_tool', 'No tool with that name'],
            ['internal_error', 'Something went wrong on our side. Check current state with the get_* tools before retrying'],
          ].map(([c, m]) => [<Code key="c">{c}</Code>, m])}
        />
      </Section>

      <Section id="troubleshooting" title="Troubleshooting">
        <Table
          head={['Problem', 'What to do']}
          rows={[
            ['"Missing or malformed API key"', <>Check the header is exactly <Code>Authorization: Bearer nw_mcp_…</Code>.</>],
            ['"Invalid API key" or "This API key has expired"', 'Create a new key here and update your assistant.'],
            ['Account refused (403)', 'Turn on Agency Features in Profile, and ask Newsworthy to enable MCP access.'],
            ['A tool is missing from the assistant', 'The key lacks that permission. Create a key that has it.'],
            ['"Brand not found"', 'The key may be limited to other brands. list_brands shows what it can reach.'],
            ['Can\'t create a press release', 'Run get_brand and complete everything under readiness, and check get_credits.'],
            ['Submission refused', 'Run get_press_release and fix the items under readiness.'],
            ['Image upload fails', `Check the format and size (${MB(MAX_IMAGE_BYTES)} max). Use image_url for large files.`],
            ['Rate limited (429)', `Slow down to under ${MCP_KEY_LIMIT_PER_MIN} requests a minute per key.`],
          ]}
        />
        <p>If you still need help, send Newsworthy support the tool name, the time and the message it returned. Never send the key itself.</p>
      </Section>

      <Section id="security" title="Security">
        <ul className="list-disc pl-5 space-y-1">
          <li>Treat keys like passwords. Don&apos;t paste them into shared documents, chats, tickets or screenshots.</li>
          <li>Create one key per assistant or project, with only the permissions and brands it needs, and the shortest expiry that works.</li>
          <li>Revoke keys you no longer use, or that may have been exposed.</li>
          <li>Only allow an app if you started the connection yourself and recognize where the sign-in page says you&apos;ll be sent back to.</li>
          <li>Every tool call is recorded in an audit log with the key or connected app, the tool and whether it succeeded (not the content you sent).</li>
          <li>Keys only reach brands your own account owns or belongs to, never other accounts&apos; brands.</li>
        </ul>
      </Section>
    </div>
  )
}
