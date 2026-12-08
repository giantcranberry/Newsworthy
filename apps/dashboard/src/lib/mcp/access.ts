import { db } from '@/db'
import { company, releases } from '@/db/schema'
import { and, eq, inArray, isNull, or } from 'drizzle-orm'
import { getCompanyAccess, getUserCompanyIds, hasMinRole, type TeamRole } from '@/lib/team-auth'
import type { McpContext } from './auth'

/** An error whose message is safe to show to the calling agent. */
export class McpToolError extends Error {
  constructor(message: string, public readonly code: string = 'invalid_request') {
    super(message)
    this.name = 'McpToolError'
  }
}

export type BrandRow = typeof company.$inferSelect

/** Does the key's brand allow-list (if any) let it reach this company? */
export function keyAllowsCompany(ctx: McpContext, companyId: number): boolean {
  return ctx.companyIds === null || ctx.companyIds.includes(companyId)
}

/**
 * Resolve a brand by uuid for this key. Platform-admin override is deliberately
 * NOT applied: an MCP key only ever reaches brands its own account owns or is a
 * team member of, and only those on the key's allow-list.
 */
export async function requireBrand(
  ctx: McpContext,
  brandUuid: string,
  minRole: TeamRole = 'brand_admin',
): Promise<BrandRow> {
  const access = await getCompanyAccess(brandUuid, ctx.userId, false)
  // Same message for "doesn't exist" and "not yours" so uuids can't be probed.
  if (
    !access ||
    access.company.isDeleted === true ||
    !keyAllowsCompany(ctx, access.company.id)
  ) {
    throw new McpToolError('Brand not found', 'not_found')
  }
  if (!hasMinRole(access.role, minRole)) {
    throw new McpToolError('Your account does not have enough access to this brand for that action', 'forbidden')
  }
  ctx.audit.companyId = access.company.id
  return access.company
}

/** Brands this key can reach (owned + team memberships, minus deleted/archived). */
export async function listReachableBrands(ctx: McpContext, minRole: TeamRole = 'collaborator'): Promise<BrandRow[]> {
  let ids = await getUserCompanyIds(ctx.userId, minRole)
  if (ctx.companyIds !== null) ids = ids.filter((id) => ctx.companyIds!.includes(id))
  if (ids.length === 0) return []
  return db
    .select()
    .from(company)
    .where(
      and(
        inArray(company.id, ids),
        or(eq(company.isDeleted, false), isNull(company.isDeleted)),
        or(eq(company.isArchived, false), isNull(company.isArchived)),
      ),
    )
    .orderBy(company.companyName)
}

export type ReleaseRow = typeof releases.$inferSelect

/** Resolve a release by uuid, requiring access to its brand. */
export async function requireRelease(
  ctx: McpContext,
  releaseUuid: string,
  minRole: TeamRole = 'brand_admin',
): Promise<{ release: ReleaseRow; brand: BrandRow }> {
  const release = await db.query.releases.findFirst({ where: eq(releases.uuid, releaseUuid) })
  if (!release || release.isDeleted === true) {
    throw new McpToolError('Press release not found', 'not_found')
  }
  const brand = await db.query.company.findFirst({ where: eq(company.id, release.companyId) })
  if (!brand) throw new McpToolError('Press release not found', 'not_found')
  // Reuse the brand check (membership, allow-list, role).
  await requireBrand(ctx, brand.uuid, minRole)
  return { release, brand }
}

/** Statuses in which the owner may still edit a release (matches PUT /api/pr). */
export const EDITABLE_RELEASE_STATUSES = ['start', 'draft', 'draftnxt'] as const

export function assertEditable(release: Pick<ReleaseRow, 'status'>): void {
  if (!(EDITABLE_RELEASE_STATUSES as readonly string[]).includes(release.status)) {
    throw new McpToolError(
      `This press release is "${release.status}" and can no longer be edited here`,
      'not_editable',
    )
  }
}
