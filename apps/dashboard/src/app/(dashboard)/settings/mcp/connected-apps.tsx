'use client'

import { useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Link2, Unplug } from 'lucide-react'

interface Connection {
  uuid: string
  name: string
  site: string | null
  scopes: string[]
  brands: string[] | null
  lastUsedAt: string | null
  expiresAt: string | null
  createdAt: string
}

// Apps connected with "Sign in with Newsworthy" (MCP OAuth). Disconnecting uses
// the same revoke endpoint as API keys; the app's tokens stop working at once.
export function ConnectedApps({ connections: initial }: { connections: Connection[] }) {
  const [connections, setConnections] = useState(initial)
  const [target, setTarget] = useState<Connection | null>(null)
  const [busy, setBusy] = useState(false)

  if (connections.length === 0) return null

  async function disconnect(uuid: string) {
    setBusy(true)
    try {
      const res = await fetch(`/api/mcp/keys?uuid=${uuid}`, { method: 'DELETE' })
      if (res.ok) setConnections((prev) => prev.filter((c) => c.uuid !== uuid))
    } finally {
      setBusy(false)
      setTarget(null)
    }
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Connected apps</CardTitle>
          <CardDescription>Apps you connected by signing in with Newsworthy, such as ChatGPT, Claude or Grok.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {connections.map((c) => (
            <div key={c.uuid} className="flex items-start justify-between gap-3 p-4 border border-gray-200 dark:border-gray-800 rounded-lg">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <Link2 className="h-4 w-4 text-blue-600 dark:text-blue-400" />
                  <span className="font-medium">{c.name}</span>
                  {c.site && <span className="text-xs text-gray-500 dark:text-gray-400 break-all">{c.site}</span>}
                </div>
                <div className="flex flex-wrap gap-1">
                  {c.scopes.map((s) => (
                    <Badge key={s} variant="secondary" className="text-xs">{s}</Badge>
                  ))}
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  Brands: {c.brands === null ? 'all brands in your account' : c.brands.join(', ') || 'none'} · Connected{' '}
                  {new Date(c.createdAt).toLocaleDateString()}
                  {c.lastUsedAt ? ` · Last used ${new Date(c.lastUsedAt).toLocaleDateString()}` : ' · Never used'}
                  {c.expiresAt ? ` · Expires ${new Date(c.expiresAt).toLocaleDateString()}` : ''}
                </p>
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="text-red-600 dark:text-red-400"
                onClick={() => setTarget(c)}
                aria-label={`Disconnect ${c.name}`}
              >
                <Unplug className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <Dialog open={!!target} onOpenChange={(open) => !open && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Disconnect {target?.name}?</DialogTitle>
            <DialogDescription>
              The app loses access immediately. To use it again, connect it again from the app and sign in.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setTarget(null)}>Cancel</Button>
            <Button variant="destructive" disabled={busy} onClick={() => target && disconnect(target.uuid)}>
              {busy ? 'Disconnecting...' : 'Disconnect'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
