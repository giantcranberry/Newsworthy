import { redirect } from 'next/navigation'
import Script from 'next/script'
import { auth, getEffectiveSession } from '@/lib/auth'
import { db } from '@/db'
import { company, companyMembers, mcpAccountAccess, users } from '@/db/schema'
import { eq, and } from 'drizzle-orm'
import { accountGateError } from '@/lib/mcp/auth'
import { DashboardShell } from './dashboard-shell'

const GOOGLE_ADS_ID = 'AW-18056538801'

async function canUserCreateContent(userId: number): Promise<boolean> {
  // User can create content if they own any company
  const ownedCompany = await db.query.company.findFirst({
    where: and(eq(company.userId, userId), eq(company.isDeleted, false)),
    columns: { id: true },
  })
  if (ownedCompany) return true

  // Or if they have collaborator+ role on any team
  const memberships = await db
    .select({ role: companyMembers.role })
    .from(companyMembers)
    .where(eq(companyMembers.userId, userId))

  if (memberships.length === 0) return true // No memberships = new user, allow creating
  return memberships.some((m) => m.role !== 'client')
}

/** MCP is on when the account passes the same gate the MCP endpoint enforces. */
async function isMcpEnabled(userId: number): Promise<boolean> {
  const [user] = await db
    .select({ isAgency: users.isAgency, mcpEnabled: mcpAccountAccess.enabled, isDeleted: users.isDeleted })
    .from(users)
    .leftJoin(mcpAccountAccess, eq(mcpAccountAccess.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1)
  return !!user && accountGateError(user) === null
}

export default async function DashboardLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const session = await auth()

  if (!session) {
    redirect('/login')
  }

  const effectiveSession = await getEffectiveSession()
  const userId = parseInt(effectiveSession?.user?.id || '0')
  const [canCreate, mcpEnabled] = userId > 0
    ? await Promise.all([canUserCreateContent(userId), isMcpEnabled(userId)])
    : [true, false]

  return (
    <>
      <Script
        strategy="afterInteractive"
        src={`https://www.googletagmanager.com/gtag/js?id=${GOOGLE_ADS_ID}`}
      />
      <Script
        id="google-ads-dashboard"
        strategy="afterInteractive"
        dangerouslySetInnerHTML={{
          __html: `
            window.dataLayer = window.dataLayer || [];
            function gtag(){dataLayer.push(arguments);}
            gtag('js', new Date());
            gtag('config', '${GOOGLE_ADS_ID}');
          `,
        }}
      />
      <DashboardShell canCreateContent={canCreate} mcpEnabled={mcpEnabled}>{children}</DashboardShell>
    </>
  )
}
