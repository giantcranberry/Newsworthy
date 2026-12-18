'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { AlertCircle, Loader2, PlugZap } from 'lucide-react'

interface AuditRow {
  id: number
  tool: string
  ok: boolean
  detail: string | null
  createdAt: string
}

interface McpAccessCardProps {
  userId: number
  isAgency: boolean
  mcpEnabled: boolean
  enabledAt: string | null
  enabledByEmail: string | null
  activeKeyCount: number
  recent: AuditRow[]
}

export function McpAccessCard({
  userId,
  isAgency,
  mcpEnabled,
  enabledAt,
  enabledByEmail,
  activeKeyCount,
  recent,
}: McpAccessCardProps) {
  const router = useRouter()
  const [busy, setBusy] = useState<'toggle' | 'revoke' | null>(null)
  const [error, setError] = useState<string | null>(null)

  async function patch(payload: Record<string, unknown>, kind: 'toggle' | 'revoke') {
    setBusy(kind)
    setError(null)
    try {
      const res = await fetch(`/api/admin/users/${userId}/mcp`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || 'Request failed')
        return
      }
      router.refresh()
    } catch {
      setError('Request failed')
    } finally {
      setBusy(null)
    }
  }

  const live = mcpEnabled && isAgency

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base flex items-center gap-2">
          <PlugZap className="h-4 w-4" />
          MCP Access
          <Badge variant={live ? 'default' : 'secondary'}>{live ? 'Active' : mcpEnabled ? 'Enabled, not agency' : 'Off'}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="text-sm space-y-3">
        <p className="text-gray-500 dark:text-gray-400">
          Lets this agency account manage brands and submit press releases to the editorial queue through the MCP API,
          skipping stakeholder approval. Requires both this switch and Agency Features on the account; enabling MCP
          turns Agency Features on if they are off.
        </p>

        <p>
          <span className="text-gray-500 dark:text-gray-400">Agency features:</span>{' '}
          <strong>{isAgency ? 'On' : 'Off'}</strong>
        </p>
        {mcpEnabled && (
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Enabled{enabledAt ? ` ${new Date(enabledAt).toLocaleString()}` : ''}
            {enabledByEmail ? ` by ${enabledByEmail}` : ''}. Active keys: {activeKeyCount}.
          </p>
        )}
        {mcpEnabled && !isAgency && (
          <p className="flex items-start gap-2 text-amber-700 dark:text-amber-400 text-xs">
            <AlertCircle className="h-4 w-4 shrink-0" />
            Agency Features are off for this account, so MCP calls are refused. Turn them back on in the user&apos;s profile, or
            disable and re-enable MCP here.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant={mcpEnabled ? 'outline' : 'default'}
            disabled={busy !== null}
            onClick={() => patch({ enabled: !mcpEnabled }, 'toggle')}
          >
            {busy === 'toggle' && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {mcpEnabled ? 'Disable MCP' : 'Enable MCP'}
          </Button>
          {activeKeyCount > 0 && (
            <Button
              size="sm"
              variant="outline"
              className="border-red-300 text-red-700"
              disabled={busy !== null}
              onClick={() => {
                if (confirm(`Revoke all ${activeKeyCount} active MCP key(s) for this user?`)) patch({ revokeAllKeys: true }, 'revoke')
              }}
            >
              {busy === 'revoke' && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Revoke all keys
            </Button>
          )}
        </div>

        {error && <p className="text-red-600 text-xs">{error}</p>}

        {recent.length > 0 && (
          <div className="pt-2">
            <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">Recent calls</p>
            <ul className="space-y-1">
              {recent.map((r) => (
                <li key={r.id} className="text-xs flex flex-wrap gap-x-2">
                  <span className={r.ok ? 'text-green-700 dark:text-green-400' : 'text-red-700 dark:text-red-400'}>{r.ok ? 'ok' : 'fail'}</span>
                  <span className="font-mono">{r.tool}</span>
                  <span className="text-gray-400">{new Date(r.createdAt).toLocaleString()}</span>
                  {r.detail && <span className="text-gray-500 dark:text-gray-400 break-all">{r.detail}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
