import { z } from 'zod'
import { db } from '@/db'
import { mcpAuditLog } from '@/db/schema'
import type { McpContext } from './auth'
import { McpToolError } from './access'
import { hasScope } from './scopes'
import { MCP_TOOLS, findTool, type McpTool } from './tools'

// A small, stateless implementation of the MCP Streamable HTTP transport:
// each POST carries one JSON-RPC message and is answered with plain JSON (no
// SSE, no sessions), which the spec allows and which suits serverless hosting.

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05']
export const SERVER_INFO = { name: 'newsworthy-mcp', title: 'Newsworthy', version: '1.0.0' }

const SERVER_INSTRUCTIONS = [
  'Newsworthy MCP for agency accounts: maintain brand profiles and submit press releases to the editorial queue.',
  'Typical flow: list_brands (or create_brand) -> upload_brand_logo + add_contact + update_brand (newsroom title/description) until get_brand readiness is complete',
  '-> create_press_release -> attach_release_image (news images) + set_release_social_image -> submit_press_release.',
  'Press releases need a credit: check get_credits. Submission goes straight to editors and skips stakeholder approval.',
].join(' ')

export interface JsonRpcRequest {
  jsonrpc: '2.0'
  id?: string | number | null
  method: string
  params?: Record<string, unknown>
}

export interface JsonRpcResponse {
  jsonrpc: '2.0'
  id: string | number | null
  result?: unknown
  error?: { code: number; message: string; data?: unknown }
}

const rpcError = (id: JsonRpcResponse['id'], code: number, message: string): JsonRpcResponse => ({
  jsonrpc: '2.0',
  id,
  error: { code, message },
})

const schemaCache = new Map<string, Record<string, unknown>>()

/** JSON Schema of a tool's arguments, as sent in tools/list (also used by the docs page). */
export function inputSchemaFor(tool: McpTool): Record<string, unknown> {
  let schema = schemaCache.get(tool.name)
  if (!schema) {
    const { $schema: _ignored, ...rest } = z.toJSONSchema(tool.input, { io: 'input', unrepresentable: 'any' }) as Record<string, unknown>
    schema = rest
    schemaCache.set(tool.name, schema)
  }
  return schema
}

/** Tools visible to this key: those whose scope it holds. */
export function visibleTools(ctx: McpContext): McpTool[] {
  return MCP_TOOLS.filter((t) => hasScope(ctx.scopes, t.scope))
}

function toolDescriptor(tool: McpTool) {
  return {
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: inputSchemaFor(tool),
    annotations: {
      title: tool.title,
      readOnlyHint: !!tool.readOnly,
      destructiveHint: !!tool.destructive,
      openWorldHint: false,
    },
  }
}

const toolError = (message: string, code?: string) => ({
  isError: true,
  content: [{ type: 'text', text: code ? `${message} [${code}]` : message }],
})

/** Short, content-free summary for the audit log: ids only, never bodies or images. */
function auditSummary(args: unknown): string | null {
  if (!args || typeof args !== 'object') return null
  const ids = Object.entries(args as Record<string, unknown>)
    .filter(([k, v]) => /(_uuid|^kind|^status)$/.test(k) && typeof v === 'string')
    .map(([k, v]) => `${k}=${v}`)
  return ids.length ? ids.join(' ').slice(0, 300) : null
}

async function writeAudit(ctx: McpContext, tool: string, ok: boolean, detail: string | null) {
  try {
    await db.insert(mcpAuditLog).values({
      userId: ctx.userId,
      keyId: ctx.keyId,
      companyId: ctx.audit.companyId ?? null,
      tool,
      ok,
      detail: detail ? detail.slice(0, 500) : null,
    })
  } catch (err) {
    console.error('[MCP] audit log write failed:', err)
  }
}

async function callTool(params: Record<string, unknown> | undefined, baseCtx: McpContext) {
  const name = typeof params?.name === 'string' ? params.name : ''
  const tool = findTool(name)
  if (!tool) return toolError(`Unknown tool "${name}"`, 'unknown_tool')

  // Fresh scratch space per call so a batch can't mix up audit rows.
  const ctx: McpContext = { ...baseCtx, audit: {} }

  if (!hasScope(ctx.scopes, tool.scope)) {
    await writeAudit(ctx, tool.name, false, `missing scope ${tool.scope}`)
    return toolError(`This API key does not have the "${tool.scope}" scope required for ${tool.name}.`, 'insufficient_scope')
  }

  const parsed = tool.input.safeParse(params?.arguments ?? {})
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.') || 'arguments'}: ${i.message}`).join('; ')
    return toolError(`Invalid arguments: ${issues}`, 'invalid_arguments')
  }

  try {
    const result = await tool.run(parsed.data, ctx)
    await writeAudit(ctx, tool.name, true, auditSummary(parsed.data))
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
      structuredContent: result && typeof result === 'object' ? result : { result },
    }
  } catch (err) {
    if (err instanceof McpToolError) {
      await writeAudit(ctx, tool.name, false, `${err.code}: ${err.message}`)
      return toolError(err.message, err.code)
    }
    console.error(`[MCP] ${tool.name} failed:`, err)
    await writeAudit(ctx, tool.name, false, 'internal error')
    return toolError('Something went wrong while running this tool. Check the current state with the get_* tools before retrying.', 'internal_error')
  }
}

/**
 * Handle one JSON-RPC message. Returns null for notifications (no response
 * body; the HTTP layer answers 202).
 */
export async function handleMcpMessage(msg: JsonRpcRequest, ctx: McpContext): Promise<JsonRpcResponse | null> {
  const isNotification = msg.id === undefined || msg.id === null
  // A client's reply to a server request (we never send any): acknowledge, no body
  if (msg && typeof msg === 'object' && !('method' in msg) && ('result' in msg || 'error' in msg)) return null
  if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
    return rpcError(msg?.id ?? null, -32600, 'Invalid Request')
  }

  switch (msg.method) {
    case 'initialize': {
      const requested = typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : ''
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(requested) ? requested : SUPPORTED_PROTOCOL_VERSIONS[0]
      return {
        jsonrpc: '2.0',
        id: msg.id ?? null,
        result: {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: SERVER_INSTRUCTIONS,
        },
      }
    }

    case 'ping':
      return { jsonrpc: '2.0', id: msg.id ?? null, result: {} }

    case 'tools/list':
      return { jsonrpc: '2.0', id: msg.id ?? null, result: { tools: visibleTools(ctx).map(toolDescriptor) } }

    case 'tools/call':
      return { jsonrpc: '2.0', id: msg.id ?? null, result: await callTool(msg.params, ctx) }

    default:
      // notifications/* (initialized, cancelled, ...) need no reply
      if (isNotification || msg.method.startsWith('notifications/')) return null
      return rpcError(msg.id ?? null, -32601, 'Method not found')
  }
}
