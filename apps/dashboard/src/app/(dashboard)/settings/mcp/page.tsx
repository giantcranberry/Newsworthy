import { getEffectiveSession } from '@/lib/auth'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { db } from '@/db'
import { company, mcpAccountAccess, mcpApiKeys, users } from '@/db/schema'
import { and, eq, inArray } from 'drizzle-orm'
import { getUserCompanyIds } from '@/lib/team-auth'
import { getAppBaseUrl } from '@/lib/email'
import { accountGateError } from '@/lib/mcp/auth'
import { MCP_SCOPES, normalizeScopes } from '@/lib/mcp/scopes'
import { Card, CardContent } from '@/components/ui/card'
import { McpKeysClient } from './mcp-keys-client'
import { McpDocs } from './mcp-docs'

export default async function McpAccessPage() {
  // Effective session: when impersonating, this is the impersonated user's
  // status and keys, matching /api/mcp/keys.
  const session = await getEffectiveSession()
  if (!session?.user?.id) redirect('/login')
  const userId = parseInt(session.user.id)

  const [user] = await db
    .select({ isAgency: users.isAgency, mcpEnabled: mcpAccountAccess.enabled, isDeleted: users.isDeleted })
    .from(users)
    .leftJoin(mcpAccountAccess, eq(mcpAccountAccess.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1)

  const blocked = user ? accountGateError(user) : 'Account not found.'
  const endpoint = `${getAppBaseUrl()}/api/mcp`

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">MCP Access</h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">
          Connect an AI assistant (Claude, ChatGPT, Cursor, your own agent) over the Model Context Protocol to maintain brand profiles,
          upload images and Share Lists, and submit press releases straight to the Newsworthy editorial queue.{' '}
          <a href="#overview" className="text-blue-600 dark:text-blue-400 hover:underline">Read the documentation</a>.
        </p>
      </div>

      {blocked ? (
        <Card>
          <CardContent className="py-8 text-center text-gray-600 dark:text-gray-400 space-y-2">
            <p>{blocked}</p>
            {user && !user.isAgency && (
              <p>
                <Link href="/profile" className="text-blue-600 dark:text-blue-400 hover:underline">
                  Open your profile
                </Link>{' '}
                to turn on Agency Features.
              </p>
            )}
          </CardContent>
        </Card>
      ) : (
        <McpAccessLoaded userId={userId} endpoint={endpoint} />
      )}

      {/* Shown whether or not the account is eligible yet, so users can read up before access is enabled. */}
      <McpDocs endpoint={endpoint} />
    </div>
  )
}

async function McpAccessLoaded({ userId, endpoint }: { userId: number; endpoint: string }) {
  const rows = await db.select().from(mcpApiKeys).where(eq(mcpApiKeys.userId, userId)).orderBy(mcpApiKeys.createdAt)

  const brandIds = [...new Set(rows.flatMap((r) => r.companyIds ?? []))]
  const keyBrands = brandIds.length
    ? await db.select({ id: company.id, name: company.companyName }).from(company).where(inArray(company.id, brandIds))
    : []
  const nameById = new Map(keyBrands.map((b) => [b.id, b.name]))

  const ids = await getUserCompanyIds(userId, 'brand_admin')
  const brands = ids.length
    ? await db
        .select({ uuid: company.uuid, name: company.companyName })
        .from(company)
        .where(and(inArray(company.id, ids), eq(company.isDeleted, false)))
        .orderBy(company.companyName)
    : []

  return (
    <McpKeysClient
      endpoint={endpoint}
      scopes={Object.entries(MCP_SCOPES).map(([id, description]) => ({ id, description }))}
      brands={brands}
      initialKeys={rows.map((r) => ({
        uuid: r.uuid,
        name: r.name,
        keyPrefix: r.keyPrefix,
        scopes: normalizeScopes(r.scopes),
        brands: r.companyIds === null ? null : r.companyIds.map((id) => nameById.get(id) ?? 'Unknown brand'),
        isActive: !!r.isActive && !r.revokedAt,
        lastUsedAt: r.lastUsedAt?.toISOString() ?? null,
        expiresAt: r.expiresAt?.toISOString() ?? null,
        createdAt: r.createdAt.toISOString(),
      }))}
    />
  )
}
