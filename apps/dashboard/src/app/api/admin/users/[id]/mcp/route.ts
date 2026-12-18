import { NextRequest, NextResponse } from 'next/server'
import { auth } from '@/lib/auth'
import { db } from '@/db'
import { mcpAccountAccess, mcpApiKeys, userProfiles, users } from '@/db/schema'
import { notifyUserMcpEnabled } from '@/lib/mcp/access-requests'
import { and, eq } from 'drizzle-orm'

// Admin control of a user's MCP access. Platform admins only (not editors or
// staff): MCP lets an account submit press releases to the editorial queue
// without stakeholder approval, so granting it is an admin decision.

async function requireAdmin() {
  const session = await auth()
  if (!(session?.user as any)?.isAdmin) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const
  }
  return { adminId: parseInt(session!.user!.id!) } as const
}

// PATCH { enabled: boolean }          — switch MCP access on/off for the account
// PATCH { revokeAllKeys: true }       — revoke every active MCP key of the account
// PATCH { declineRequest: true }      — decline the account's pending access request
export async function PATCH(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const gate = await requireAdmin()
  if ('error' in gate) return gate.error

  const userId = parseInt((await params).id)
  if (isNaN(userId)) return NextResponse.json({ error: 'Invalid user ID' }, { status: 400 })

  const body = await request.json().catch(() => ({}))

  const [target] = await db
    .select({
      id: users.id,
      email: users.email,
      isAgency: users.isAgency,
      firstName: userProfiles.firstName,
      wasEnabled: mcpAccountAccess.enabled,
    })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .leftJoin(mcpAccountAccess, eq(mcpAccountAccess.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1)
  if (!target) return NextResponse.json({ error: 'User not found' }, { status: 404 })

  if (body.revokeAllKeys === true) {
    const revoked = await db
      .update(mcpApiKeys)
      .set({ isActive: false, revokedAt: new Date() })
      .where(and(eq(mcpApiKeys.userId, userId), eq(mcpApiKeys.isActive, true)))
      .returning({ id: mcpApiKeys.id })
    console.info(`[MCP] admin ${gate.adminId} revoked ${revoked.length} key(s) for user ${userId}`)
    return NextResponse.json({ success: true, revoked: revoked.length })
  }

  if (body.declineRequest === true) {
    const now = new Date()
    await db
      .update(mcpAccountAccess)
      .set({ declinedAt: now, updatedAt: now })
      .where(and(eq(mcpAccountAccess.userId, userId), eq(mcpAccountAccess.enabled, false)))
    console.info(`[MCP] admin ${gate.adminId} declined the MCP access request of user ${userId}`)
    return NextResponse.json({ success: true })
  }

  if (typeof body.enabled !== 'boolean') {
    return NextResponse.json({ error: 'enabled (boolean) is required' }, { status: 400 })
  }

  const now = new Date()
  const values = body.enabled
    ? { enabled: true, enabledAt: now, enabledBy: gate.adminId, updatedAt: now }
    : { enabled: false, enabledAt: null, enabledBy: null, updatedAt: now }
  // MCP only works for agency accounts, so enabling it also turns Agency
  // Features on. Disabling MCP leaves Agency Features as they are.
  const turnOnAgency = body.enabled && !target.isAgency
  await db.transaction(async (tx) => {
    await tx
      .insert(mcpAccountAccess)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: mcpAccountAccess.userId, set: values })
    if (turnOnAgency) await tx.update(users).set({ isAgency: true }).where(eq(users.id, userId))
  })

  console.info(
    `[MCP] admin ${gate.adminId} ${body.enabled ? 'enabled' : 'disabled'} MCP for user ${userId}` +
      (turnOnAgency ? ' and turned on Agency Features' : ''),
  )
  if (body.enabled && !target.wasEnabled) {
    await notifyUserMcpEnabled({ email: target.email, name: target.firstName })
  }
  return NextResponse.json({ success: true, enabled: body.enabled, isAgency: target.isAgency || turnOnAgency })
}
