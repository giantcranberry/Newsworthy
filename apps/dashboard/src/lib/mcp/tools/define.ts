import type { z } from 'zod'
import type { McpContext } from '../auth'
import type { McpScope } from '../scopes'

export interface McpTool<S extends z.ZodType = z.ZodType> {
  name: string
  title: string
  description: string
  /** The single scope a key must hold to call this tool. */
  scope: McpScope
  input: S
  /** Hints for clients: read-only tools never change anything. */
  readOnly?: boolean
  destructive?: boolean
  run: (args: z.infer<S>, ctx: McpContext) => Promise<unknown>
}

export function defineTool<S extends z.ZodType>(tool: McpTool<S>): McpTool {
  return tool as unknown as McpTool
}
