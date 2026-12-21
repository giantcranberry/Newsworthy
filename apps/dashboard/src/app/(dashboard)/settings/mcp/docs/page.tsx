import { getEffectiveSession } from '@/lib/auth'
import { redirect } from 'next/navigation'
import { getAppBaseUrl } from '@/lib/email'
import { McpDocs } from '../mcp-docs'

// Readable by any signed-in user, so people can learn about MCP before access is enabled.
export default async function McpDocsPage() {
  const session = await getEffectiveSession()
  if (!session?.user?.id) redirect('/login')
  return <McpDocs endpoint={`${getAppBaseUrl()}/api/mcp`} />
}
