import type { ReactNode } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { MCP_SCOPES, type McpScope } from '@/lib/mcp/scopes'
import { brandTools } from '@/lib/mcp/tools/brands'
import { assetTools } from '@/lib/mcp/tools/assets'
import { shareListTools } from '@/lib/mcp/tools/sharelist'
import { MAX_RELEASE_IMAGES, releaseTools } from '@/lib/mcp/tools/releases'
import { COMPARE_FACTORS, MAX_STATS_RELEASES, reportTools } from '@/lib/mcp/tools/reports'
import type { McpTool } from '@/lib/mcp/tools/define'
import { SERVER_INFO, SUPPORTED_PROTOCOL_VERSIONS, inputSchemaFor } from '@/lib/mcp/server'
import { MAX_IMAGE_BYTES } from '@/lib/mcp/images'
import { MAX_SHARE_LIST_BATCH } from '@/lib/share-list'
import { MAX_ACTIVE_OAUTH_CONNECTIONS } from '@/lib/mcp/oauth/config'
import { ChevronRight } from 'lucide-react'
import { AiLogo, type AiLogoName } from './ai-logos'
import {
  MCP_DEFAULT_EXPIRY_DAYS,
  MCP_IP_LIMIT_PER_MIN,
  MCP_KEY_LIMIT_PER_MIN,
  MCP_MAX_ACTIVE_KEYS,
  MCP_MAX_BATCH,
  MCP_MAX_BODY_BYTES,
  MCP_MAX_EXPIRY_DAYS,
} from '@/lib/mcp/limits'

// Complete MCP documentation, rendered on /settings/mcp/docs. The tool
// reference is generated from the tool definitions and the same JSON Schemas
// sent to clients in tools/list, so it cannot drift from what the server does.

const TOOL_GROUPS: { title: string; tools: McpTool[] }[] = [
  { title: 'Brands and PR contacts', tools: brandTools },
  { title: 'Logos and images', tools: assetTools },
  { title: 'Share List', tools: shareListTools },
  { title: 'Press releases', tools: releaseTools },
  { title: 'Analytics', tools: reportTools },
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

const LINK = 'text-blue-600 dark:text-blue-400 hover:underline'

function Ext({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={LINK} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  )
}

function Sub({ children }: { children: ReactNode }) {
  return <p className="font-medium text-gray-900 dark:text-gray-100">{children}</p>
}

function Steps({ children }: { children: ReactNode }) {
  return <ol className="list-decimal pl-5 space-y-1.5">{children}</ol>
}

function Prompt({ children }: { children: ReactNode }) {
  return (
    <p className="border-l-2 border-blue-300 dark:border-blue-700 pl-3 italic text-gray-800 dark:text-gray-200">{children}</p>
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

// Each AI tool, how it connects, and where its instructions are.
const CLIENTS: { id: string; name: string; how: 'signin' | 'either' | 'key'; logos: AiLogoName[]; tint: string }[] = [
  { id: 'chatgpt', name: 'ChatGPT', how: 'signin', logos: ['openai'], tint: 'text-gray-900 dark:text-white' },
  { id: 'claude', name: 'Claude', how: 'signin', logos: ['claude'], tint: '' },
  { id: 'grok', name: 'Grok', how: 'signin', logos: ['grok'], tint: 'text-gray-900 dark:text-white' },
  { id: 'claude-code', name: 'Claude Code', how: 'either', logos: ['claudeCode'], tint: '' },
  { id: 'cursor', name: 'Cursor', how: 'either', logos: ['cursor'], tint: 'text-gray-900 dark:text-white' },
  { id: 'vscode', name: 'VS Code (Copilot)', how: 'either', logos: ['copilot'], tint: 'text-gray-900 dark:text-white' },
  { id: 'apis', name: 'OpenAI and xAI APIs', how: 'key', logos: ['openai', 'xai'], tint: 'text-gray-900 dark:text-white' },
  { id: 'other-clients', name: 'Other apps and agents', how: 'key', logos: ['mcp'], tint: 'text-gray-900 dark:text-white' },
]

const HOW: Record<(typeof CLIENTS)[number]['how'], { label: string; className: string }> = {
  signin: { label: 'Sign in', className: 'bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400' },
  either: { label: 'Sign in or key', className: 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-400' },
  key: { label: 'MCP key', className: 'bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-400' },
}

// What people use the MCP for, an example request, and where it's explained.
const USE_CASES = [
  { id: 'use-brand', title: 'Set up a brand', href: '#workflow' },
  { id: 'use-images', title: 'Add logos and images', href: '#images' },
  { id: 'use-draft', title: 'Write a press release', href: '#releases' },
  { id: 'use-submit', title: 'Submit for distribution', href: '#releases' },
  { id: 'use-share-list', title: 'Manage a Share List', href: '#share-list' },
  { id: 'use-status', title: 'Check credits and status', href: '#releases' },
  { id: 'use-stats', title: 'Report on results', href: '#stats' },
] as const

const REFERENCE = [
  ['overview', 'Overview'],
  ['requirements', 'Requirements'],
  ['keys', 'Keys and connected apps'],
  ['connect', 'How connecting works'],
  ['permissions', 'Permissions'],
  ['workflow', 'Typical workflow'],
  ['images', 'Images'],
  ['share-list', 'Share List'],
  ['releases', 'Press releases and credits'],
  ['stats', 'Analytics'],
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
  const claudeCodeSignIn = `claude mcp add --transport http newsworthy ${endpoint}`
  const cursorSignIn = JSON.stringify({ mcpServers: { newsworthy: { url: endpoint } } }, null, 2)
  const vscodeSignIn = JSON.stringify({ servers: { newsworthy: { type: 'http', url: endpoint } } }, null, 2)
  const vscodeKey = JSON.stringify(
    {
      inputs: [{ type: 'promptString', id: 'newsworthy-key', description: 'Newsworthy MCP key', password: true }],
      servers: {
        newsworthy: { type: 'http', url: endpoint, headers: { Authorization: 'Bearer ${input:newsworthy-key}' } },
      },
    },
    null,
    2,
  )
  const curlTest = `curl -s ${endpoint} \\
  -H "Authorization: Bearer nw_mcp_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"list_brands","arguments":{}}}'`

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">MCP Documentation</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">
          Everything you need to set up, connect and use the Newsworthy MCP server. The tool reference below is generated from the
          live server, so it always matches what your assistant sees.
        </p>
      </div>

      <Card id="start" className="scroll-mt-20">
        <CardHeader>
          <CardTitle>Start here</CardTitle>
          <CardDescription>Pick your AI tool for step-by-step setup, or jump to what you want to do.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5 text-sm">
          <div>
            <p className="font-medium text-gray-900 dark:text-gray-100 mb-2">1. Connect your AI tool</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {CLIENTS.map((c) => (
                <a
                  key={c.id}
                  href={`#${c.id}`}
                  className="group flex items-center gap-3 rounded-lg border border-blue-300 dark:border-blue-800 bg-white dark:bg-gray-900 px-3 py-2.5 shadow-sm transition-all hover:-translate-y-0.5 hover:border-blue-500 hover:shadow-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                >
                  <span className={`flex shrink-0 items-center gap-1 ${c.tint}`}>
                    {c.logos.map((l) => (
                      <AiLogo key={l} name={l} className={c.logos.length > 1 ? 'h-5 w-5' : 'h-7 w-7'} />
                    ))}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-gray-900 dark:text-gray-100">{c.name}</span>
                    <span className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ${HOW[c.how].className}`}>
                      {HOW[c.how].label}
                    </span>
                  </span>
                  <ChevronRight className="h-4 w-4 shrink-0 text-blue-400 transition-transform group-hover:translate-x-0.5 group-hover:text-blue-600" />
                </a>
              ))}
            </div>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">
              <strong>Sign in</strong>: add the server URL in the app and sign in with Newsworthy; no key needed.{' '}
              <strong>MCP key</strong>: create a key under <a href="/settings/mcp" className={LINK}>Manage MCP</a> and paste it into the tool.
            </p>
          </div>
          <div>
            <p className="font-medium text-gray-900 dark:text-gray-100 mb-2">2. Ask it to do something</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {USE_CASES.map((u) => (
                <a
                  key={u.id}
                  href={`#${u.id}`}
                  className="block rounded-lg border border-gray-200 dark:border-gray-800 p-3 hover:border-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 transition-colors font-medium text-gray-900 dark:text-gray-100"
                >
                  {u.title}
                </a>
              ))}
            </div>
          </div>
          <div>
            <p className="font-medium text-gray-900 dark:text-gray-100 mb-2">Reference</p>
            <nav aria-label="Documentation contents" className="flex flex-wrap gap-x-4 gap-y-1">
              {REFERENCE.map(([id, label]) => (
                <a key={id} href={`#${id}`} className={LINK}>
                  {label}
                </a>
              ))}
            </nav>
          </div>
        </CardContent>
      </Card>

      <Section id="overview" title="Overview">
        <p>
          The Newsworthy MCP server lets an AI assistant (ChatGPT, Claude, Grok, Cursor or your own agent) work in your account over the Model
          Context Protocol. With it, an assistant can:
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>Create and update brand profiles, newsroom settings and PR contacts</li>
          <li>Upload brand logos, news images and social images</li>
          <li>View and update a brand&apos;s Share List</li>
          <li>Draft press releases, attach images and check what is still missing</li>
          <li>Submit press releases to the Newsworthy editorial queue</li>
          <li>Report on how distributed press releases performed, one at a time or up to {MAX_STATS_RELEASES} side by side</li>
        </ul>
        <p className="text-amber-700 dark:text-amber-400">
          Releases submitted through MCP go straight to Newsworthy editors and skip stakeholder approval. Each submission uses one press
          release credit.
        </p>
      </Section>

      <Section id="use-cases" title="What you can ask" description="Type requests like these in your AI tool once it's connected. Replace the details with your own.">
        <div id="use-brand" className="scroll-mt-20 space-y-1.5">
          <Sub>Set up a brand</Sub>
          <Prompt>Create a Newsworthy brand for Acme Robotics using the details on acmerobotics.com. Make Jane Doe (jane@acmerobotics.com) the PR contact, then tell me what&apos;s still missing.</Prompt>
          <p>Needs <Code>brands:write</Code>. The assistant creates the brand, fills in what it can and lists the missing items. See <a href="#workflow" className={LINK}>Typical workflow</a>.</p>
        </div>
        <div id="use-images" className="scroll-mt-20 space-y-1.5">
          <Sub>Add logos and images</Sub>
          <Prompt>Use this file as Acme Robotics&apos; logo, and add the attached product photo as a news image.</Prompt>
          <p>Needs <Code>assets:write</Code>. Attach the files in the chat, or give a public link to them. See <a href="#images" className={LINK}>Images</a>.</p>
        </div>
        <div id="use-draft" className="scroll-mt-20 space-y-1.5">
          <Sub>Write a press release</Sub>
          <Prompt>Draft a press release for Acme Robotics announcing our new warehouse robot, launching March 3. Use the product photo, and tell me anything that&apos;s still needed before it can be submitted.</Prompt>
          <p>Needs <Code>releases:write</Code>. Drafts stay in your account until you submit them; you can also open and edit them in the dashboard. See <a href="#releases" className={LINK}>Press releases and credits</a>.</p>
        </div>
        <div id="use-submit" className="scroll-mt-20 space-y-1.5">
          <Sub>Submit for distribution</Sub>
          <Prompt>Show me the final Acme Robotics release, then submit it for distribution.</Prompt>
          <p>
            Needs <Code>releases:submit</Code>, which is off unless you choose it. Submitting sends the release straight to Newsworthy
            editors (skipping stakeholder approval) and uses one press release credit. Read the release before you confirm.
          </p>
        </div>
        <div id="use-share-list" className="scroll-mt-20 space-y-1.5">
          <Sub>Manage a Share List</Sub>
          <Prompt>Add the people in this spreadsheet to Acme Robotics&apos; Share List, and remove anyone from example.com.</Prompt>
          <p>Needs <Code>sharelist:write</Code>. New members get a welcome email. See <a href="#share-list" className={LINK}>Share List</a>.</p>
        </div>
        <div id="use-status" className="scroll-mt-20 space-y-1.5">
          <Sub>Check credits and status</Sub>
          <Prompt>How many press release credits do I have left, and what&apos;s the status of my Acme Robotics releases? Did an editor leave any feedback?</Prompt>
          <p>Needs <Code>brands:read</Code> and <Code>releases:read</Code>. Reading never changes anything.</p>
        </div>
        <div id="use-stats" className="scroll-mt-20 space-y-1.5">
          <Sub>Report on results</Sub>
          <Prompt>How did the Acme Robotics warehouse robot release perform? Show views, shares, pickups and AI visibility.</Prompt>
          <Prompt>Summarize how Acme Robotics&apos; releases since January 1 performed, in a table, and tell me which got the most engagement.</Prompt>
          <Prompt>Do my Acme Robotics releases do better on Tuesdays or Thursdays, in the morning or afternoon? Does headline length or tone make a difference?</Prompt>
          <p>Needs <Code>analytics:read</Code>. Brand analytics cover up to {MAX_STATS_RELEASES} releases at a time. See <a href="#stats" className={LINK}>Analytics</a>.</p>
        </div>
      </Section>

      <Section id="requirements" title="Requirements">
        <p>All three are required, and all are re-checked on every request:</p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>
            <strong>MCP access is enabled</strong> for your account by the Newsworthy team. Ask for it with{' '}
            <strong>Advanced AI Tools → Request MCP Access</strong> in the side menu; we&apos;ll email you when
            it&apos;s on.
          </li>
          <li>
            <strong>Agency Features</strong> are on for your account. They&apos;re turned on automatically when MCP access is approved;
            if you later turn them off in{' '}
            <a href="/profile" className="text-blue-600 dark:text-blue-400 hover:underline">Profile</a>, MCP stops working until you turn
            them back on.
          </li>
          <li>
            <strong>A way in:</strong> sign in from a chat app (ChatGPT, Claude, Grok), or an active MCP key created under{' '}
            <a href="/settings/mcp" className={LINK}>Advanced AI Tools → Manage MCP</a>.
          </li>
        </ol>
        <p>
          If Agency Features are turned off or an administrator disables MCP access, every key and connected app on the account stops working immediately.
          The keys are not deleted and work again once access is restored, unless they have expired or been revoked.
        </p>
      </Section>

      <Section id="keys" title="Keys and connected apps">
        <p className="font-medium text-gray-900 dark:text-gray-100">Create a key</p>
        <ol className="list-decimal pl-5 space-y-1">
          <li>Open <a href="/settings/mcp" className={LINK}>Advanced AI Tools → Manage MCP</a> and click <strong>Create MCP Key</strong>.</li>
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

      <Section id="connect" title="How connecting works" description={`Server URL: ${endpoint} (remote MCP, Streamable HTTP)`}>
        <p>Every AI tool connects to the same server URL, in one of two ways:</p>
        <Table
          head={['', 'Sign in with Newsworthy', 'MCP key']}
          rows={[
            ['For', 'ChatGPT, Claude, Grok, and Claude Code, Cursor or VS Code if you prefer', 'Claude Code, Cursor, VS Code, the OpenAI and xAI APIs, scripts and your own agents'],
            ['Setup', 'Add the server URL in the app, sign in, choose permissions, click Allow', 'Create a key under Manage MCP, then put it in the tool’s settings'],
            ['Acts as', 'You, with the permissions you chose when signing in', 'You, with the key’s permissions'],
            ['Manage it', <span key="m">Listed under <strong>Connected apps</strong> under Manage MCP; disconnect any time</span>, <span key="k">Listed under your keys in Manage MCP; revoke any time</span>],
          ]}
        />
        <Sub>What happens when you sign in</Sub>
        <Steps>
          <li>The app opens a Newsworthy page. Sign in if you aren&apos;t already.</li>
          <li>Check the app&apos;s name and where you&apos;ll be sent back to. Only continue if you started the connection yourself.</li>
          <li>
            Choose what the app may do. Everything except <Code>releases:submit</Code> is selected unless the app asked for specific
            permissions; tick <Code>releases:submit</Code> only if you want the app to send releases to editors.
          </li>
          <li>Optionally limit it to some brands, and choose how long it stays connected (30 to 365 days).</li>
          <li>Click <strong>Allow</strong>. You&apos;re sent back to the app, which can now use Newsworthy.</li>
        </Steps>
        <p>
          When the connection expires, or after you disconnect it, the app asks you to sign in again. Connecting the same app again replaces
          its earlier connection, so you can do that to change its permissions.
        </p>
      </Section>

      <Section id="chatgpt" title="ChatGPT" description="Sign in. Custom MCP servers are available on ChatGPT Business and Enterprise/Edu, on the web.">
        <Steps>
          <li>
            In ChatGPT on the web, open <Ext href="https://chatgpt.com/plugins">Plugins</Ext>, click the <strong>+</strong> button, then{' '}
            <strong>Add custom MCP server</strong>.
          </li>
          <li>Enter the name <Code>Newsworthy</Code> (and a description if you like).</li>
          <li>Under <strong>Connection</strong>, enter the MCP server URL <Code>{endpoint}</Code>, and choose <strong>OAuth</strong> as the authentication.</li>
          <li>Review the warning, tick <strong>I understand and want to continue</strong>, then click <strong>Create as a plugin</strong>.</li>
          <li>Sign in to Newsworthy when ChatGPT asks, choose permissions and click <strong>Allow</strong>.</li>
          <li>Start a new chat, type <strong>@</strong> and pick Newsworthy, then ask: <em>&quot;List my Newsworthy brands.&quot;</em> Mention it with @ again in follow-up messages.</li>
        </Steps>
        <p>
          In Business workspaces only admins and owners can create plugins for custom MCP servers; on Enterprise and Edu, admins can let
          others create them with the <strong>Create plugins with MCPs</strong> permission. Developer mode isn&apos;t needed. ChatGPT asks
          you to confirm before running tools that change things. See OpenAI&apos;s{' '}
          <Ext href="https://help.openai.com/en/articles/12584461-developer-mode-apps-and-full-mcp-connectors-in-chatgpt-beta">guide to custom MCP servers</Ext>.
        </p>
      </Section>

      <Section id="claude" title="Claude (claude.ai, desktop app and mobile)" description="Sign in. Available on Free (one custom connector), Pro, Max, Team and Enterprise plans.">
        <Steps>
          <li>
            <strong>Individual plans:</strong> open <Ext href="https://claude.ai/customize/connectors">Connectors</Ext> in Settings, click{' '}
            <strong>Add</strong>, then <strong>Add custom connector</strong>.{' '}
            <strong>Team and Enterprise:</strong> an Owner first adds it under <strong>Organization settings → Connectors</strong>.
          </li>
          <li>Enter the name <Code>Newsworthy</Code> and the server URL <Code>{endpoint}</Code>. Leave the advanced settings empty, and click <strong>Add</strong>.</li>
          <li>Click <strong>Connect</strong>, sign in to Newsworthy, choose permissions and click <strong>Allow</strong>. On Team and Enterprise plans each member connects with their own Newsworthy account.</li>
          <li>In a chat, open the <strong>+</strong> (tools) menu and make sure Newsworthy is turned on, then ask: <em>&quot;List my Newsworthy brands.&quot;</em></li>
        </Steps>
        <p>
          Connectors added on claude.ai also work in the Claude desktop and mobile apps. Claude asks before running tools unless you
          choose <strong>Always allow</strong>; keep asking for tools that submit releases. See{' '}
          <Ext href="https://claude.com/docs/connectors/custom/remote-mcp">Claude&apos;s connector guide</Ext>.
        </p>
        <p className="text-xs text-gray-500 dark:text-gray-400">
          Using a key instead: choose <strong>No sign-in</strong> and add the request header <Code>authorization</Code> with the value{' '}
          <Code>Bearer nw_mcp_YOUR_KEY</Code>. On Team and Enterprise plans everyone in the organization then shares that one key.
        </p>
      </Section>

      <Section id="grok" title="Grok" description="Sign in.">
        <Steps>
          <li>Open <Ext href="https://grok.com/connectors">grok.com/connectors</Ext> and choose to add a custom connector.</li>
          <li>Enter the name <Code>Newsworthy</Code> and the server URL <Code>{endpoint}</Code>.</li>
          <li>Sign in to Newsworthy when Grok asks, choose permissions and click <strong>Allow</strong>.</li>
          <li>In a chat, turn on the Newsworthy connector and ask: <em>&quot;List my Newsworthy brands.&quot;</em></li>
        </Steps>
        <p>Custom connectors depend on your Grok plan. To use Grok models from code instead, see <a href="#apis" className={LINK}>the OpenAI and xAI APIs</a>.</p>
      </Section>

      <Section id="claude-code" title="Claude Code" description="Sign in or MCP key.">
        <Sub>Sign in</Sub>
        <Pre>{claudeCodeSignIn}</Pre>
        <p>
          Then start Claude Code, type <Code>/mcp</Code>, choose <strong>newsworthy</strong> and <strong>Authenticate</strong>. Your browser
          opens the Newsworthy sign-in page.
        </p>
        <Sub>With an MCP key</Sub>
        <Pre>{claudeCode}</Pre>
        <p>
          Add <Code>--scope user</Code> to use it in every project, or <Code>--scope project</Code> to share it with a repository through{' '}
          <Code>.mcp.json</Code> (never commit a key; use sign-in for shared projects).
        </p>
      </Section>

      <Section id="cursor" title="Cursor" description="Sign in or MCP key.">
        <p>
          Open <strong>Cursor Settings → MCP</strong> (or <strong>Tools &amp; Integrations</strong>) and add a new MCP server, or edit{' '}
          <Code>~/.cursor/mcp.json</Code> (all projects) or <Code>.cursor/mcp.json</Code> (one project).
        </p>
        <Sub>Sign in</Sub>
        <Pre>{cursorSignIn}</Pre>
        <p>Cursor shows <strong>Needs login</strong> (or <strong>Connect</strong>) next to the server. Click it and sign in to Newsworthy.</p>
        <Sub>With an MCP key</Sub>
        <Pre>{remoteJson}</Pre>
      </Section>

      <Section id="vscode" title="VS Code (GitHub Copilot)" description="Sign in or MCP key. Use Copilot Chat in Agent mode.">
        <p>
          Run <strong>MCP: Add Server</strong> from the Command Palette and choose HTTP, or create <Code>.vscode/mcp.json</Code> in your
          workspace (run <strong>MCP: Open User Configuration</strong> for all workspaces).
        </p>
        <Sub>Sign in</Sub>
        <Pre>{vscodeSignIn}</Pre>
        <p>Start the server from the file or the MCP servers list; VS Code asks you to sign in to Newsworthy.</p>
        <Sub>With an MCP key</Sub>
        <Pre>{vscodeKey}</Pre>
        <p>VS Code asks for the key the first time and stores it securely, so it isn&apos;t written into the file.</p>
      </Section>

      <Section id="apis" title="The OpenAI and xAI APIs" description="MCP key. For your own code calling GPT or Grok models.">
        <p>
          Pass an MCP key in the remote MCP tool&apos;s <Code>authorization</Code> field. It isn&apos;t stored, so send it with every
          request.
        </p>
        <Sub>OpenAI Responses API</Sub>
        <Pre>{openaiExample}</Pre>
        <p>
          <Code>require_approval: &quot;always&quot;</Code> makes the API stop and ask your code to approve each tool call. Set it to{' '}
          <Code>&quot;never&quot;</Code> only for keys without <Code>releases:submit</Code>. Use <Code>allowed_tools</Code> to limit which
          tools the model can see. See <Ext href="https://developers.openai.com/api/docs/guides/tools-connectors-mcp">OpenAI&apos;s MCP guide</Ext>.
        </p>
        <Sub>xAI API (Grok models)</Sub>
        <Pre>{xaiExample}</Pre>
        <p>See <Ext href="https://docs.grok.com/developers/tools/remote-mcp">xAI&apos;s remote MCP guide</Ext>.</p>
      </Section>

      <Section id="other-clients" title="Other apps and your own agent" description="MCP key, or sign in if the app supports MCP OAuth.">
        <Sub>Apps that take a JSON config (Windsurf, Cline and others)</Sub>
        <Pre>{remoteJson}</Pre>
        <Sub>Apps that only run local servers (including the Claude desktop app&apos;s config file)</Sub>
        <p>Bridge to the remote server with <Code>mcp-remote</Code> (requires Node.js):</p>
        <Pre>{bridgeJson}</Pre>
        <Sub>Your own agent</Sub>
        <p>
          Any MCP client library that supports Streamable HTTP works, with the key in the <Code>Authorization</Code> header. Apps that
          support MCP sign-in can discover it automatically from the server URL. You can also call the server directly with JSON-RPC; see{' '}
          <a href="#protocol" className={LINK}>Protocol and limits</a>.
        </p>
        <Sub>Test a key from a terminal</Sub>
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
          <Code>analytics:read</Code> is always included. New keys start with every permission except <Code>releases:submit</Code> selected. Add it only for an assistant you trust to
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

      <Section id="stats" title="Analytics">
        <p>
          With <Code>analytics:read</Code>, an assistant can read the same numbers as the clipping report in the dashboard, for any
          distributed release (status <Code>sent</Code>) on the brands the key can reach. Numbers fill in over the first 24 hours after
          distribution; <Code>report_complete</Code> is <Code>false</Code> until then.
        </p>
        <ul className="list-disc pl-5 space-y-1">
          <li>
            <Code>get_press_release_analytics</Code>: current views and other metrics for one release. Views, shares, engagements, PDF downloads, cost per engagement, pickups
            by channel, AI and search visibility (AI training, AI answer engine and search engine fetches, and confirmed AI citations), the
            views and shares timeline, and up to 100 placement links.
          </li>
          <li>
            <Code>get_brand_analytics</Code>: combined totals and a per-release breakdown across a brand&apos;s releases, up to{' '}
            {MAX_STATS_RELEASES} at a time, most recent first. Filter by distribution date with <Code>released_after</Code> and{' '}
            <Code>released_before</Code>, or pass up to {MAX_STATS_RELEASES} specific <Code>release_uuids</Code>. Asking for more than{' '}
            {MAX_STATS_RELEASES} is refused.
          </li>
          <li>
            Compare what works: every release in <Code>get_brand_analytics</Code> lists its factors, and <Code>compare_by</Code> returns
            average views, shares, engagements, pickups and AI fetches grouped by any of{' '}
            {COMPARE_FACTORS.map((f, i) => (
              <span key={f}>{i > 0 ? ', ' : ''}<Code>{f}</Code></span>
            ))}
            . Day, time and month use <Code>America/New_York</Code> unless you pass a <Code>timezone</Code>. Tone isn&apos;t stored, so the
            headline and summary are included for your assistant to judge tone, angle or any other quality itself.
          </li>
          <li>
            With at most {MAX_STATS_RELEASES} releases per request, treat differences between small groups as hints, not proof, and remember
            that releases from the last 24 hours are still collecting numbers.
          </li>
          <li>Releases that haven&apos;t been distributed yet are listed with <Code>stats_available: false</Code> and the reason.</li>
          <li>Each result includes <Code>report_url</Code>, a link to the full clipping report in the dashboard.</li>
        </ul>
        <p>
          <Code>analytics:read</Code> is included with every MCP key and connected app on an MCP-enabled account, including keys and
          connections made before analytics existed. It only reads, and only for brands the key can reach.
        </p>

        <Sub>What the numbers mean</Sub>
        <Table
          head={['Field', 'Meaning']}
          rows={[
            [<Code key="f">totals.views</Code>, 'Reads of the release across the Newsworthy network and partner sites, including LinkedIn impressions where available'],
            [<Code key="f">totals.shares</Code>, 'Visits that came from people sharing the release (for example your Share List)'],
            [<Code key="f">totals.engagements</Code>, 'Views plus shares'],
            [<Code key="f">totals.pdf_downloads</Code>, 'Downloads of the release PDF'],
            [<Code key="f">totals.cost_per_engagement_usd</Code>, 'The effective cost per engagement shown on the clipping report'],
            [<Code key="f">pickups.total</Code>, 'Placements across every channel below (podcasts and translations are counted separately)'],
            [<Code key="f">pickups.online_news</Code>, 'Online news sites'],
            [<Code key="f">pickups.isp_portals</Code>, 'ISP and portal news pages'],
            [<Code key="f">pickups.financial_markets</Code>, 'Financial and market news sites'],
            [<Code key="f">pickups.enhanced_distribution</Code>, 'Enhanced distribution publications (for releases with that upgrade)'],
            [<Code key="f">pickups.industry_circuits</Code>, 'Industry circuits, such as HR or cannabis, for releases in those categories'],
            [<Code key="f">pickups.newsramp_and_social</Code>, 'Newsramp sites and social posts (LinkedIn, X, Bluesky, Threads and others)'],
            [<Code key="f">pickups.podcasts</Code>, 'Podcast episodes made from the release'],
            [<Code key="f">pickups.translations</Code>, 'Translated versions of the release'],
            [<Code key="f">ai_visibility.ai_training_fetches</Code>, 'Times AI model training crawlers fetched the release'],
            [<Code key="f">ai_visibility.ai_answer_engine_fetches</Code>, 'Times AI answer engines (ChatGPT, Perplexity, Google AI and others) fetched it to answer a question'],
            [<Code key="f">ai_visibility.search_engine_fetches</Code>, 'Times search engines fetched it for their index'],
            [<Code key="f">ai_visibility.ai_citations</Code>, 'Confirmed citations of the release in AI search answers; cited_by lists the products'],
            [<Code key="f">ai_citations</Code>, 'get_press_release_analytics only: each citation with the product, the question asked and the date'],
            [<Code key="f">timeline</Code>, 'get_press_release_analytics only: views and shares per hour (first 3 days), per day (to 3 months), then per month'],
            [<Code key="f">placements</Code>, 'get_press_release_analytics only: up to 100 links to where the release appeared, with the channel'],
            [<Code key="f">report_complete</Code>, 'false during the first 24 hours after distribution, while numbers are still coming in'],
            [<Code key="f">as_of</Code>, 'When the numbers were last refreshed (they are refreshed every few hours)'],
          ]}
        />

        <Sub>Comparing releases</Sub>
        <Table
          head={['Factor', 'Values']}
          rows={[
            [<Code key="f">day_of_week</Code>, 'Sunday to Saturday, when the release was distributed'],
            [<Code key="f">time_of_day</Code>, 'overnight (12am-6am), early morning (6am-9am), morning (9am-12pm), afternoon (12pm-5pm), evening (5pm-12am)'],
            [<Code key="f">hour_of_day</Code>, '00:00 to 23:00'],
            [<Code key="f">month</Code>, 'January to December'],
            [<Code key="f">headline_length</Code>, 'short (under 60 characters), medium (60-89), long (90-119), very long (120+)'],
            [<Code key="f">body_length</Code>, 'short (under 300 words), medium (300-499), long (500-799), very long (800+)'],
            [<Code key="f">headline_style</Code>, 'question, contains a number, two-part (colon or dash), statement'],
            [<Code key="f">images</Code>, 'no images, 1 image, 2+ images'],
            [<Code key="f">video</Code>, 'has video, no video'],
            [<Code key="f">primary_category</Code>, 'The release\'s first category'],
          ]}
        />
        <p>
          Each group in <Code>comparisons</Code> reports how many releases it holds and their average views, shares, engagements, pickups,
          AI fetches (training plus answer engines) and search engine fetches, best first. Each release also carries its exact values
          (<Code>headline_characters</Code>, <Code>body_words</Code>, <Code>image_count</Code>, <Code>has_pullquote</Code>) and its{' '}
          <Code>headline</Code> and <Code>summary</Code>, so your assistant can compare tone, angle or anything else it can read.
        </p>
        <Sub>Example arguments</Sub>
        <Pre>{JSON.stringify({ brand_uuid: 'BRAND_UUID', released_after: '2026-01-01', compare_by: ['day_of_week', 'time_of_day', 'headline_length'], timezone: 'America/Chicago' }, null, 2)}</Pre>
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
            ['Sign-in page says the request can\'t be used', 'Remove the connector in the app and add it again with the exact server URL, then try again.'],
            ['Sign-in page says MCP access isn\'t available', 'Turn on Agency Features in Profile, and ask Newsworthy to enable MCP access for your account.'],
            ['A connected app stopped working', 'Its connection expired or was disconnected. Reconnect it in the app and sign in again.'],
            ['A connected app is missing tools', 'You didn\'t allow that permission. Reconnect the app and tick it on the sign-in page.'],
            ['A tool is missing from the assistant (key)', 'The key lacks that permission. Create a key that has it.'],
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
