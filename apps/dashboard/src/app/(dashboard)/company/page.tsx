import { getEffectiveSession } from "@/lib/auth";
import { db } from "@/db";
import { company, brandCredits, companyMembers, users, releases } from "@/db/schema";
import { eq, and, desc, sql, inArray, or, isNull } from "drizzle-orm";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Plus } from "lucide-react";
import { CompanyList } from "./company-list";
import { getUserCompanyIds } from "@/lib/team-auth";
import { getClipsTotalStats } from "@/services/report";

async function getUserCompanies(userId: number) {
  // Get companies owned by the user
  const owned = await db.query.company.findMany({
    where: and(
      eq(company.userId, userId),
      eq(company.isDeleted, false),
      eq(company.isArchived, false),
    ),
    orderBy: desc(company.id),
  });

  // Get companies where user is a team member
  const memberships = await db
    .select({ companyId: companyMembers.companyId, role: companyMembers.role })
    .from(companyMembers)
    .where(eq(companyMembers.userId, userId));

  const ownedIds = new Set(owned.map((c) => c.id));

  // Build role map: owned companies are "owner", team companies use their membership role
  const roleMap: Record<number, string> = {};
  for (const c of owned) {
    roleMap[c.id] = 'owner';
  }
  for (const m of memberships) {
    if (!ownedIds.has(m.companyId)) {
      roleMap[m.companyId] = m.role;
    }
  }

  // Filter out companies already in owned list
  const sharedIds = memberships
    .map((m) => m.companyId)
    .filter((id) => !ownedIds.has(id));

  let shared: typeof owned = [];
  if (sharedIds.length > 0) {
    shared = await db.query.company.findMany({
      where: and(
        inArray(company.id, sharedIds),
        eq(company.isDeleted, false),
        eq(company.isArchived, false),
      ),
      orderBy: desc(company.id),
    });
  }

  return { companies: [...owned, ...shared], roleMap };
}

async function getBrandCredits(
  companyIds: number[],
): Promise<Map<number, number>> {
  if (companyIds.length === 0) return new Map();

  const results = await db
    .select({
      companyId: brandCredits.companyId,
      balance: sql<number>`COALESCE(SUM(${brandCredits.credits}), 0)`.as(
        "balance",
      ),
    })
    .from(brandCredits)
    .where(
      sql`${brandCredits.companyId} IN (${sql.join(
        companyIds.map((id) => sql`${id}`),
        sql`, `,
      )})`,
    )
    .groupBy(brandCredits.companyId);

  const creditMap = new Map<number, number>();
  for (const row of results) {
    if (row.companyId !== null) {
      creditMap.set(row.companyId, Number(row.balance));
    }
  }
  return creditMap;
}

export default async function CompaniesPage() {
  const session = await getEffectiveSession();
  const userId = parseInt(session?.user?.id || "0");
  const { companies, roleMap } = await getUserCompanies(userId);
  const companyIds = companies.map((c) => c.id);
  const creditsByCompany = await getBrandCredits(companyIds);

  // Check if user can create content (owns any company or has collaborator+ role)
  const editableIds = await getUserCompanyIds(userId, 'collaborator');
  const canCreate = editableIds.length > 0;

  // Convert Map to plain object for client component
  const creditsRecord: Record<number, number> = {};
  for (const [key, value] of creditsByCompany) {
    creditsRecord[key] = value;
  }

  // Fetch engagement stats per company
  const engagementRecord: Record<number, { views: number; shares: number; total: number }> = {};
  if (companyIds.length > 0) {
    const sentReleases = await db.query.releases.findMany({
      where: and(
        inArray(releases.companyId, companyIds),
        or(eq(releases.isDeleted, false), isNull(releases.isDeleted)),
        eq(releases.status, 'sent'),
      ),
      columns: { companyId: true, prhashId: true },
    });

    const prhashIds = sentReleases
      .map((r) => r.prhashId)
      .filter((id): id is string => !!id);

    if (prhashIds.length > 0) {
      // Map prhash_id -> companyId
      const prhashToCompany: Record<string, number> = {};
      for (const r of sentReleases) {
        if (r.prhashId && r.companyId) prhashToCompany[r.prhashId] = r.companyId;
      }

      try {
        const { pageviews, shares } = await getClipsTotalStats(prhashIds);

        for (const [prhashId, views] of Object.entries(pageviews)) {
          const cid = prhashToCompany[prhashId];
          if (!cid) continue;
          if (!engagementRecord[cid]) engagementRecord[cid] = { views: 0, shares: 0, total: 0 };
          engagementRecord[cid].views += views;
        }
        for (const [prhashId, shareCount] of Object.entries(shares)) {
          const cid = prhashToCompany[prhashId];
          if (!cid) continue;
          if (!engagementRecord[cid]) engagementRecord[cid] = { views: 0, shares: 0, total: 0 };
          engagementRecord[cid].shares += shareCount;
        }
        for (const cid of Object.keys(engagementRecord)) {
          const e = engagementRecord[Number(cid)];
          e.total = e.views + e.shares;
        }
      } catch (err) {
        console.error('Company engagement stats error:', err);
      }
    }
  }

  // Check which companies have Multi Brand Features (owner has isAgency)
  const ownerIds = [...new Set(companies.map((c) => c.userId))];
  const agencyRecord: Record<number, boolean> = {};
  if (ownerIds.length > 0) {
    const agencyUsers = await db
      .select({ id: users.id, isAgency: users.isAgency })
      .from(users)
      .where(inArray(users.id, ownerIds));
    const agencySet = new Set(agencyUsers.filter((u) => u.isAgency).map((u) => u.id));
    for (const co of companies) {
      agencyRecord[co.id] = agencySet.has(co.userId);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-gray-100">Brands</h1>
          <p className="text-gray-600 dark:text-gray-400">
            Manage your company and brand profiles
          </p>
        </div>
        {canCreate && (
          <Link href="/company/add" data-tour="brands-add">
            <Button className="gap-2 bg-cyan-800 dark:bg-cyan-600 text-white dark:text-white hover:bg-cyan-900 dark:hover:bg-cyan-700 cursor-pointer">
              <Plus className="h-4 w-4" />
              Add Brand
            </Button>
          </Link>
        )}
      </div>

      <CompanyList
        companies={companies.map((co) => ({
          id: co.id,
          uuid: co.uuid!,
          companyName: co.companyName,
          logoUrl: co.logoUrl,
          website: co.website,
          city: co.city,
          state: co.state,
        }))}
        creditsByCompany={creditsRecord}
        rolesByCompany={roleMap}
        agencyByCompany={agencyRecord}
        engagementByCompany={engagementRecord}
      />
    </div>
  );
}
