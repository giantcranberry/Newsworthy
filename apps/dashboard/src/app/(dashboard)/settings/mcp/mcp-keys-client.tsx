'use client'

import { useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog'
import { Key, Plus, Trash2, Copy, Check, AlertTriangle } from 'lucide-react'
import { isBaselineScope } from '@/lib/mcp/scopes'

interface McpKey {
  uuid: string
  name: string
  keyPrefix: string
  scopes: string[]
  brands: string[] | null
  isActive: boolean
  lastUsedAt: string | null
  expiresAt: string | null
  createdAt: string | null
}

interface Props {
  endpoint: string
  scopes: { id: string; description: string }[]
  brands: { uuid: string; name: string }[]
  initialKeys: McpKey[]
}

// Sensible starting point: manage brands and drafts, but not submit.
const DEFAULT_SCOPES = ['brands:read', 'brands:write', 'assets:write', 'sharelist:write', 'releases:read', 'releases:write', 'analytics:read']
const EXPIRY_OPTIONS = [30, 90, 180, 365]

export function McpKeysClient({ endpoint, scopes, brands, initialKeys }: Props) {
  const [keys, setKeys] = useState<McpKey[]>(initialKeys)
  const [showCreate, setShowCreate] = useState(false)
  const [revokeId, setRevokeId] = useState<string | null>(null)
  const [newKey, setNewKey] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [name, setName] = useState('')
  const [selectedScopes, setSelectedScopes] = useState<string[]>(DEFAULT_SCOPES)
  const [restrictBrands, setRestrictBrands] = useState(false)
  const [selectedBrands, setSelectedBrands] = useState<string[]>([])
  const [expiresInDays, setExpiresInDays] = useState(90)

  const toggle = (list: string[], set: (v: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id])

  function copy(text: string, label: string) {
    navigator.clipboard.writeText(text)
    setCopied(label)
    setTimeout(() => setCopied(null), 2000)
  }

  function closeCreate() {
    setShowCreate(false)
    setNewKey(null)
    setName('')
    setSelectedScopes(DEFAULT_SCOPES)
    setRestrictBrands(false)
    setSelectedBrands([])
    setExpiresInDays(90)
    setError(null)
  }

  async function reload() {
    const res = await fetch('/api/mcp/keys')
    if (res.ok) setKeys((await res.json()).keys)
  }

  async function create() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/mcp/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: name.trim(),
          scopes: selectedScopes,
          expiresInDays,
          brandUuids: restrictBrands ? selectedBrands : [],
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Failed to create key')
        return
      }
      setNewKey(data.apiKey)
      await reload()
    } catch {
      setError('Failed to create key')
    } finally {
      setBusy(false)
    }
  }

  async function revoke(uuid: string) {
    setBusy(true)
    try {
      const res = await fetch(`/api/mcp/keys?uuid=${uuid}`, { method: 'DELETE' })
      if (res.ok) setKeys((prev) => prev.map((k) => (k.uuid === uuid ? { ...k, isActive: false } : k)))
    } finally {
      setBusy(false)
      setRevokeId(null)
    }
  }

  const clientConfig = JSON.stringify(
    { mcpServers: { newsworthy: { url: endpoint, headers: { Authorization: 'Bearer nw_mcp_YOUR_KEY' } } } },
    null,
    2,
  )
  const active = keys.filter((k) => k.isActive)
  const revoked = keys.filter((k) => !k.isActive)
  const canCreate = name.trim() && selectedScopes.length > 0 && (!restrictBrands || selectedBrands.length > 0)

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Connect your assistant</CardTitle>
          <CardDescription>
            Remote MCP server (Streamable HTTP). Create a key below, then add this to your MCP client's configuration.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex items-center gap-2">
            <code className="flex-1 p-2 bg-gray-100 dark:bg-gray-800 rounded text-sm break-all">{endpoint}</code>
            <Button variant="outline" size="sm" onClick={() => copy(endpoint, 'url')}>
              {copied === 'url' ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
            </Button>
          </div>
          <pre className="p-3 bg-gray-100 dark:bg-gray-800 rounded text-xs overflow-x-auto">{clientConfig}</pre>
          <p className="text-xs text-gray-500 dark:text-gray-400">
            Submitting a press release through MCP sends it directly to the editorial queue and skips stakeholder approval. It uses one
            press release credit from the brand (or your account), and is refused when none is available.
          </p>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={() => setShowCreate(true)}>
          <Plus className="h-4 w-4 mr-2" />
          Create MCP Key
        </Button>
      </div>

      {active.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Active Keys</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {active.map((key) => (
              <div key={key.uuid} className="flex items-start justify-between gap-3 p-4 border border-gray-200 dark:border-gray-800 rounded-lg">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <Key className="h-4 w-4 text-green-600 dark:text-green-400" />
                    <span className="font-medium">{key.name}</span>
                    <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">{key.keyPrefix}…</code>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {key.scopes.map((s) => (
                      <Badge key={s} variant="secondary" className="text-xs">{s}</Badge>
                    ))}
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Brands: {key.brands === null ? 'all brands in your account' : key.brands.join(', ') || 'none'} · Created{' '}
                    {key.createdAt ? new Date(key.createdAt).toLocaleDateString() : 'N/A'}
                    {key.lastUsedAt ? ` · Last used ${new Date(key.lastUsedAt).toLocaleDateString()}` : ' · Never used'}
                    {key.expiresAt ? ` · Expires ${new Date(key.expiresAt).toLocaleDateString()}` : ''}
                  </p>
                </div>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-red-600 dark:text-red-400"
                  onClick={() => setRevokeId(key.uuid)}
                  aria-label={`Revoke ${key.name}`}
                >
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
          </CardContent>
        </Card>
      ) : (
        <Card>
          <CardContent className="py-8 text-center text-gray-500 dark:text-gray-400">
            <Key className="h-8 w-8 mx-auto mb-3 text-gray-300 dark:text-gray-600" />
            <p>No MCP keys yet.</p>
          </CardContent>
        </Card>
      )}

      {revoked.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-gray-500 dark:text-gray-400">Revoked Keys</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {revoked.map((key) => (
              <div key={key.uuid} className="flex items-center gap-3 p-3 border border-dashed border-gray-300 dark:border-gray-700 rounded-lg opacity-60">
                <Key className="h-4 w-4 text-gray-400" />
                <span className="text-sm">{key.name}</span>
                <code className="text-xs bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded">{key.keyPrefix}…</code>
                <Badge variant="outline" className="text-xs ml-auto">Revoked</Badge>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Create dialog */}
      <Dialog open={showCreate} onOpenChange={(open) => !open && closeCreate()}>
        <DialogContent className="max-h-[90vh] overflow-y-auto">
          {!newKey ? (
            <>
              <DialogHeader>
                <DialogTitle>Create MCP Key</DialogTitle>
                <DialogDescription>
                  Give the key only the access its agent needs. You can revoke it at any time.
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-4 py-2">
                <div>
                  <Label className="mb-1.5 block">Key name</Label>
                  <Input placeholder="e.g. Claude - drafting agent" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} />
                </div>

                <div>
                  <Label className="mb-1.5 block">Permissions</Label>
                  <div className="space-y-2">
                    {scopes.map((s) => (
                      <label key={s.id} className="flex items-start gap-2 text-sm cursor-pointer">
                        <Checkbox
                          checked={isBaselineScope(s.id) || selectedScopes.includes(s.id)}
                          disabled={isBaselineScope(s.id)}
                          onCheckedChange={() => toggle(selectedScopes, setSelectedScopes, s.id)}
                          className="mt-0.5"
                        />
                        <span>
                          <code className="text-xs">{s.id}</code>
                          <span className="block text-xs text-gray-500 dark:text-gray-400">{s.description}{isBaselineScope(s.id) ? ' (always included)' : ''}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                  {selectedScopes.includes('releases:submit') && (
                    <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">
                      This key will be able to send press releases to editors without stakeholder approval, spending credits.
                    </p>
                  )}
                </div>

                <div>
                  <label className="flex items-center gap-2 text-sm cursor-pointer">
                    <Checkbox checked={restrictBrands} onCheckedChange={(v) => setRestrictBrands(v === true)} />
                    Limit to specific brands
                  </label>
                  {restrictBrands ? (
                    <div className="mt-2 max-h-40 overflow-y-auto space-y-1.5 border rounded-md p-2">
                      {brands.length === 0 && <p className="text-xs text-gray-500">No brands available.</p>}
                      {brands.map((b) => (
                        <label key={b.uuid} className="flex items-center gap-2 text-sm cursor-pointer">
                          <Checkbox checked={selectedBrands.includes(b.uuid)} onCheckedChange={() => toggle(selectedBrands, setSelectedBrands, b.uuid)} />
                          {b.name}
                        </label>
                      ))}
                    </div>
                  ) : (
                    <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      Otherwise the key can reach every brand in your account, including ones it creates. Only unrestricted keys can create brands.
                    </p>
                  )}
                </div>

                <div>
                  <Label className="mb-1.5 block">Expires after</Label>
                  <div className="flex gap-2">
                    {EXPIRY_OPTIONS.map((d) => (
                      <Button key={d} type="button" size="sm" variant={expiresInDays === d ? 'default' : 'outline'} onClick={() => setExpiresInDays(d)}>
                        {d} days
                      </Button>
                    ))}
                  </div>
                </div>

                {error && (
                  <div className="p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg">
                    <p className="text-sm text-red-700 dark:text-red-400">{error}</p>
                  </div>
                )}
              </div>

              <DialogFooter>
                <Button variant="outline" onClick={closeCreate}>Cancel</Button>
                <Button onClick={create} disabled={busy || !canCreate}>
                  {busy ? 'Creating...' : 'Create Key'}
                </Button>
              </DialogFooter>
            </>
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>MCP Key Created</DialogTitle>
                <DialogDescription>Copy your key now. You won't be able to see it again.</DialogDescription>
              </DialogHeader>
              <div className="py-4">
                <div className="flex items-center gap-2 p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg mb-4">
                  <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                  <p className="text-sm text-amber-700 dark:text-amber-400">This is the only time the full key is shown. Store it securely.</p>
                </div>
                <div className="flex items-center gap-2">
                  <code className="flex-1 p-3 bg-gray-100 dark:bg-gray-800 rounded-lg text-sm font-mono break-all">{newKey}</code>
                  <Button variant="outline" size="sm" onClick={() => copy(newKey, 'key')}>
                    {copied === 'key' ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
                  </Button>
                </div>
              </div>
              <DialogFooter>
                <Button onClick={closeCreate}>Done</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Revoke dialog */}
      <Dialog open={!!revokeId} onOpenChange={(open) => !open && setRevokeId(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Revoke MCP Key</DialogTitle>
            <DialogDescription>This immediately disables the key. Any agent using it loses access. This cannot be undone.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRevokeId(null)}>Cancel</Button>
            <Button variant="destructive" disabled={busy} onClick={() => revokeId && revoke(revokeId)}>
              {busy ? 'Revoking...' : 'Revoke Key'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
