// Requests for MCP access, made by users from Advanced AI Tools → Request MCP Access
// and approved (by enabling MCP) or declined by a platform admin.

import { getAppBaseUrl, sendEmail } from '@/lib/email'
import { sendSmsNotification } from '@/lib/twilio'

export const MCP_REQUEST_NOTE_MAX = 1000
/** After a decline, the user can ask again once this much time has passed. */
export const MCP_REREQUEST_AFTER_DECLINE_MS = 24 * 60 * 60 * 1000
/** Where admins are emailed about new requests. */
const ADMIN_NOTIFY_EMAIL = 'admin@mail.newsworthy.ai'

export type McpRequestState = 'enabled' | 'pending' | 'declined' | 'none'

export function mcpRequestState(row: {
  enabled: boolean | null
  requestedAt: Date | null
  declinedAt: Date | null
} | null | undefined): McpRequestState {
  if (!row) return 'none'
  if (row.enabled) return 'enabled'
  const requested = row.requestedAt?.getTime() ?? 0
  const declined = row.declinedAt?.getTime() ?? 0
  if (requested && requested > declined) return 'pending'
  if (declined) return 'declined'
  return 'none'
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
}

/** Text and email the admins about a new request. Best-effort: never throws. */
export async function notifyAdminsOfMcpRequest(p: { userId: number; name: string; email: string; note: string | null }) {
  const adminUrl = `${getAppBaseUrl()}/admin/users/${p.userId}`
  sendSmsNotification(`MCP access requested by ${p.name} (${p.email}): ${adminUrl}`)
  try {
    await sendEmail({
      to: ADMIN_NOTIFY_EMAIL,
      subject: `MCP access request: ${p.name} (${p.email})`,
      html: `<p><strong>${escapeHtml(p.name)}</strong> (${escapeHtml(p.email)}) asked for MCP access.</p>
${p.note ? `<p><strong>What they'll use it for:</strong><br>${escapeHtml(p.note).replace(/\n/g, '<br>')}</p>` : ''}
<p>Enabling MCP also turns on Agency Features for the account.</p>
<p><a href="${adminUrl}">Review the request</a></p>`,
      text: `${p.name} (${p.email}) asked for MCP access.\n${p.note ? `\nWhat they'll use it for:\n${p.note}\n` : ''}\nReview: ${adminUrl}`,
    })
  } catch (err) {
    console.error('[MCP] failed to email admins about an access request:', err)
  }
}

/** Tell the user MCP is now on. Best-effort: never throws. */
export async function notifyUserMcpEnabled(p: { email: string; name: string | null }) {
  const url = `${getAppBaseUrl()}/settings/mcp`
  try {
    await sendEmail({
      to: p.email,
      subject: 'Your Newsworthy MCP access is on',
      html: `<p>Hi${p.name ? ` ${escapeHtml(p.name)}` : ''},</p>
<p>MCP access is now enabled for your Newsworthy account. You can connect ChatGPT, Claude, Grok, Claude Code, Cursor and other AI tools to manage your brands and press releases.</p>
<p><a href="${url}">Open Advanced AI Tools → Manage MCP</a> for step-by-step setup for each tool.</p>`,
      text: `MCP access is now enabled for your Newsworthy account. Set up your AI tools at ${url}`,
    })
  } catch (err) {
    console.error('[MCP] failed to email user about enabled access:', err)
  }
}
