import { NextRequest, NextResponse } from 'next/server'
import { getEffectiveSession } from '@/lib/auth'
import { db } from '@/db'
import { company, mcpAccountAccess, mcpApiKeys, users } from '@/db/schema'
import { and, eq, inArray, isNull } from 'drizzle-orm'
import { v4 as uuidv4 } from 'uuid'
import { accountGateError, generateMcpKey, hashMcpKey, mcpKeyPrefix } from '@/lib/mcp/auth'
import { ALL_MCP_SCOPES, normalizeScopes, withBaselineScopes } from '@/lib/mcp/scopes'
import { getCompanyAccess, hasMinRole } from '@/lib/team-auth'
import {
  MCP_DEFAULT_EXPIRY_DAYS as DEFAULT_EXPIRY_DAYS,
  MCP_MAX_ACTIVE_KEYS as MAX_ACTIVE_KEYS,
  MCP_MAX_EXPIRY_DAYS as MAX_EXPIRY_DAYS,
} from '@/lib/mcp/limits'

// Self-service management of MCP API keys. Uses the effective session, so an
// admin impersonating a user creates and revokes keys on that user's account.
// The account must have agency features AND have been enabled for MCP by an admin.

async function requireMcpAccount() {
  const session = await getEffectiveSession()
  if (!session?.user?.id) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const
  }
  const userId = parseInt(session.user.id)
  const [user] = await db
    .select({ isAgency: users.isAgency, mcpEnabled: mcpAccountAccess.enabled, isDeleted: users.isDeleted })
    .from(users)
    .leftJoin(mcpAccountAccess, eq(mcpAccountAccess.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1)
  if (!user) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const

  const gate = accountGateError(user)
  if (gate) return { error: NextResponse.json({ error: gate }, { status: 403 }) } as const
  return { userId } as const
}

// GET — list the account's keys (never the secret)
export async function GET() {
  const gate = await requireMcpAccount()
  if ('error' in gate) return gate.error

  // API keys only; OAuth app connections are listed separately on the MCP Access page.
  const rows = await db
    .select()
    .from(mcpApiKeys)
    .where(and(eq(mcpApiKeys.userId, gate.userId), isNull(mcpApiKeys.oauthClientId)))
    .orderBy(mcpApiKeys.createdAt)

  const brandIds = [...new Set(rows.flatMap((r) => r.companyIds ?? []))]
  const brands = brandIds.length
    ? await db.select({ id: company.id, name: company.companyName }).from(company).where(inArray(company.id, brandIds))
    : []
  const nameById = new Map(brands.map((b) => [b.id, b.name]))

  return NextResponse.json({
    keys: rows.map((r) => ({
      uuid: r.uuid,
      name: r.name,
      keyPrefix: r.keyPrefix,
      scopes: withBaselineScopes(normalizeScopes(r.scopes)),
      brands: r.companyIds === null ? null : r.companyIds.map((id) => nameById.get(id) ?? 'Unknown brand'),
      isActive: !!r.isActive && !r.revokedAt,
      lastUsedAt: r.lastUsedAt,
      expiresAt: r.expiresAt,
      createdAt: r.createdAt,
    })),
  })
}

// POST — create a key. The full key is returned once and never stored.
export async function POST(request: NextRequest) {
  const gate = await requireMcpAccount()
  if ('error' in gate) return gate.error
  const { userId } = gate

  let body: any
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 })
  }

  const name = typeof body?.name === 'string' ? body.name.trim() : ''
  if (!name || name.length > 100) {
    return NextResponse.json({ error: 'Key name is required (100 characters max)' }, { status: 400 })
  }

  const scopes = normalizeScopes(body?.scopes)
  if (scopes.length === 0) {
    return NextResponse.json({ error: `Choose at least one scope (${ALL_MCP_SCOPES.join(', ')})` }, { status: 400 })
  }

  const expiryDays = body?.expiresInDays === undefined ? DEFAULT_EXPIRY_DAYS : Number(body.expiresInDays)
  if (!Number.isInteger(expiryDays) || expiryDays < 1 || expiryDays > MAX_EXPIRY_DAYS) {
    return NextResponse.json({ error: `Expiry must be between 1 and ${MAX_EXPIRY_DAYS} days` }, { status: 400 })
  }

  // Optional brand allow-list. Absent/empty = every brand the account owns.
  let companyIds: number[] | null = null
  const brandUuids: unknown = body?.brandUuids
  if (brandUuids !== undefined && brandUuids !== null) {
    if (!Array.isArray(brandUuids) || brandUuids.some((u) => typeof u !== 'string')) {
      return NextResponse.json({ error: 'brandUuids must be an array of brand uuids' }, { status: 400 })
    }
    if (brandUuids.length > 0) {
      const ids: number[] = []
      for (const uuid of brandUuids as string[]) {
        const access = await getCompanyAccess(uuid, userId, false)
        if (!access || access.company.isDeleted === true || !hasMinRole(access.role, 'brand_admin')) {
          return NextResponse.json({ error: 'You do not have sufficient access to one of the selected brands' }, { status: 403 })
        }
        ids.push(access.company.id)
      }
      companyIds = [...new Set(ids)]
    }
  }

  const active = await db
    .select({ id: mcpApiKeys.id })
    .from(mcpApiKeys)
    .where(and(eq(mcpApiKeys.userId, userId), eq(mcpApiKeys.isActive, true), isNull(mcpApiKeys.oauthClientId)))
  if (active.length >= MAX_ACTIVE_KEYS) {
    return NextResponse.json({ error: `You can have at most ${MAX_ACTIVE_KEYS} active keys. Revoke one first.` }, { status: 409 })
  }

  const apiKey = generateMcpKey()
  const [row] = await db
    .insert(mcpApiKeys)
    .values({
      uuid: uuidv4(),
      userId,
      name,
      keyHash: hashMcpKey(apiKey),
      keyPrefix: mcpKeyPrefix(apiKey),
      scopes,
      companyIds,
      expiresAt: new Date(Date.now() + expiryDays * 24 * 60 * 60 * 1000),
    })
    .returning()

  return NextResponse.json({
    apiKey, // shown once
    key: {
      uuid: row.uuid,
      name: row.name,
      keyPrefix: row.keyPrefix,
      scopes,
      brands: null as string[] | null,
      isActive: true,
      lastUsedAt: null,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
    },
  })
}

// DELETE — revoke a key (?uuid=...)
export async function DELETE(request: NextRequest) {
  // Revoking never needs the account gate: a user must always be able to kill a key.
  const session = await getEffectiveSession()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = parseInt(session.user.id)

  const uuid = new URL(request.url).searchParams.get('uuid')
  if (!uuid) return NextResponse.json({ error: 'Key uuid is required' }, { status: 400 })

  const [revoked] = await db
    .update(mcpApiKeys)
    .set({ isActive: false, revokedAt: new Date() })
    .where(and(eq(mcpApiKeys.uuid, uuid), eq(mcpApiKeys.userId, userId)))
    .returning({ id: mcpApiKeys.id })

  if (!revoked) return NextResponse.json({ error: 'API key not found' }, { status: 404 })
  return NextResponse.json({ success: true })
}
