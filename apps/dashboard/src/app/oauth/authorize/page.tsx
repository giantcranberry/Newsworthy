import Image from 'next/image'
import { redirect } from 'next/navigation'
import { and, eq, inArray } from 'drizzle-orm'
import { db } from '@/db'
import { company, mcpAccountAccess, users } from '@/db/schema'
import { auth, getEffectiveSession } from '@/lib/auth'
import { getUserCompanyIds } from '@/lib/team-auth'
import { accountGateError } from '@/lib/mcp/auth'
import { MCP_SCOPES } from '@/lib/mcp/scopes'
import { checkAuthorizeRequest, clientRedirect, type AuthorizeParams } from '@/lib/mcp/oauth/authorize'
import { redirectHost } from '@/lib/mcp/oauth/clients'
import { DEFAULT_OAUTH_GRANT_DAYS, OAUTH_GRANT_DAY_OPTIONS, issuer } from '@/lib/mcp/oauth/config'
import { ConsentForm } from './consent-form'

// OAuth authorization endpoint for the MCP server: the user signs in to
// Newsworthy and decides what an app (ChatGPT, Claude, Grok, ...) may do.

export const metadata = { title: 'Connect an app | Newsworthy', robots: { index: false } }

const PARAM_NAMES = [
  'response_type',
  'client_id',
  'redirect_uri',
  'state',
  'code_challenge',
  'code_challenge_method',
  'scope',
  'resource',
] as const

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen flex flex-col items-center bg-white dark:bg-gray-900 sm:bg-gradient-to-br sm:from-slate-50 sm:to-slate-100 dark:sm:from-gray-950 dark:sm:to-gray-900 px-6 py-8">
      <div className="flex justify-center mb-6">
        <Image src="/logo.svg" alt="Newsworthy" width={220} height={42} priority className="dark:brightness-0 dark:invert" />
      </div>
      <div className="w-full sm:max-w-lg sm:bg-white dark:bg-gray-900 sm:rounded-2xl sm:shadow-xl sm:border sm:border-slate-200 dark:border-gray-800 sm:p-8">
        {children}
      </div>
    </div>
  )
}

function Problem({ title, message }: { title: string; message: string }) {
  return (
    <Shell>
      <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">{title}</h1>
      <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">{message}</p>
    </Shell>
  )
}

export default async function AuthorizePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams
  const params: AuthorizeParams = {}
  for (const name of PARAM_NAMES) {
    const v = raw[name]
    if (typeof v === 'string') params[name] = v
  }

  const check = await checkAuthorizeRequest(params)
  if (check.kind === 'fatal') return <Problem title="This connection request can't be used" message={check.message} />
  if (check.kind === 'redirect_error') {
    redirect(clientRedirect(check.redirectUri, { error: check.error, error_description: check.description, state: check.state, iss: issuer() }))
  }

  // Sign in first, then come back to this exact request.
  const session = await auth()
  if (!session?.user) {
    const back = `/oauth/authorize?${new URLSearchParams(params as Record<string, string>).toString()}`
    redirect(`/login?next=${encodeURIComponent(back)}`)
  }
  const effective = await getEffectiveSession()
  const userId = parseInt(effective?.user?.id || '0')

  const [user] = await db
    .select({ email: users.email, isAgency: users.isAgency, mcpEnabled: mcpAccountAccess.enabled, isDeleted: users.isDeleted })
    .from(users)
    .leftJoin(mcpAccountAccess, eq(mcpAccountAccess.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1)
  const blocked = user ? accountGateError(user) : 'Account not found.'

  const ids = blocked ? [] : await getUserCompanyIds(userId, 'brand_admin')
  const brands = ids.length
    ? await db
        .select({ uuid: company.uuid, name: company.companyName })
        .from(company)
        .where(and(inArray(company.id, ids), eq(company.isDeleted, false)))
        .orderBy(company.companyName)
    : []

  return (
    <Shell>
      <ConsentForm
        request={params}
        appName={check.client.clientName}
        appUri={check.client.clientUri}
        redirectHost={redirectHost(check.redirectUri)}
        accountEmail={user?.email ?? ''}
        blocked={blocked}
        scopes={Object.entries(MCP_SCOPES).map(([id, description]) => ({ id, description }))}
        requestedScopes={check.requestedScopes}
        brands={brands}
        grantDayOptions={[...OAUTH_GRANT_DAY_OPTIONS]}
        defaultGrantDays={DEFAULT_OAUTH_GRANT_DAYS}
      />
    </Shell>
  )
}
