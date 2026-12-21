import { assetTools } from './assets'
import { brandTools } from './brands'
import type { McpTool } from './define'
import { releaseTools } from './releases'
import { reportTools } from './reports'
import { shareListTools } from './sharelist'

export const MCP_TOOLS: McpTool[] = [...brandTools, ...assetTools, ...shareListTools, ...releaseTools, ...reportTools]

const byName = new Map(MCP_TOOLS.map((t) => [t.name, t]))

export function findTool(name: string): McpTool | undefined {
  return byName.get(name)
}

export type { McpTool }
