import { NextRequest, NextResponse } from 'next/server'
import { getEffectiveSession } from '@/lib/auth'
import { db } from '@/db'
import { mcpAccountAccess, userProfiles, users } from '@/db/schema'
import { eq } from 'drizzle-orm'
import {
  MCP_REQUEST_NOTE_MAX,
  MCP_REREQUEST_AFTER_DECLINE_MS,
  mcpRequestState,
  notifyAdminsOfMcpRequest,
} from '@/lib/mcp/access-requests'

// POST { note?: string } — ask Newsworthy to turn on MCP access for the
// signed-in account. Admins are notified once per request; repeating a pending
// request changes nothing.
export async function POST(request: NextRequest) {
  const session = await getEffectiveSession()
  if (!session?.user?.id) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  const userId = parseInt(session.user.id)

  const body = await request.json().catch(() => ({}))
  const rawNote = typeof body.note === 'string' ? body.note.trim() : ''
  if (rawNote.length > MCP_REQUEST_NOTE_MAX) {
    return NextResponse.json({ error: `Keep the note under ${MCP_REQUEST_NOTE_MAX} characters.` }, { status: 400 })
  }
  const note = rawNote || null

  const [row] = await db
    .select({
      email: users.email,
      isDeleted: users.isDeleted,
      firstName: userProfiles.firstName,
      lastName: userProfiles.lastName,
      enabled: mcpAccountAccess.enabled,
      requestedAt: mcpAccountAccess.requestedAt,
      declinedAt: mcpAccountAccess.declinedAt,
    })
    .from(users)
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .leftJoin(mcpAccountAccess, eq(mcpAccountAccess.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1)
  if (!row || row.isDeleted) return NextResponse.json({ error: 'Account not found' }, { status: 404 })

  const state = mcpRequestState(row)
  if (state === 'enabled') return NextResponse.json({ state }, { status: 200 })
  if (state === 'pending') return NextResponse.json({ state, requestedAt: row.requestedAt!.toISOString() })
  if (state === 'declined' && Date.now() - row.declinedAt!.getTime() < MCP_REREQUEST_AFTER_DECLINE_MS) {
    return NextResponse.json({ error: 'Your last request was declined recently. Please try again tomorrow, or contact Newsworthy.' }, { status: 429 })
  }

  const now = new Date()
  await db
    .insert(mcpAccountAccess)
    .values({ userId, enabled: false, requestedAt: now, requestNote: note, updatedAt: now })
    .onConflictDoUpdate({ target: mcpAccountAccess.userId, set: { requestedAt: now, requestNote: note, updatedAt: now } })

  const name = [row.firstName, row.lastName].filter(Boolean).join(' ') || row.email
  console.info(`[MCP] user ${userId} requested MCP access`)
  await notifyAdminsOfMcpRequest({ userId, name, email: row.email, note })

  return NextResponse.json({ state: 'pending', requestedAt: now.toISOString() })
}
