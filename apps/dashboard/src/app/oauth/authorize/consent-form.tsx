'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { AlertTriangle, Loader2 } from 'lucide-react'
import type { AuthorizeParams } from '@/lib/mcp/oauth/authorize'
import { approveConsent, denyConsent, type ConsentResult } from './actions'
import { isBaselineScope } from '@/lib/mcp/scopes'

interface Props {
  request: AuthorizeParams
  appName: string
  appUri: string | null
  redirectHost: string
  accountEmail: string
  blocked: string | null
  scopes: { id: string; description: string }[]
  requestedScopes: string[]
  brands: { uuid: string; name: string }[]
  grantDayOptions: number[]
  defaultGrantDays: number
}

export function ConsentForm(props: Props) {
  const { request, appName, appUri, redirectHost, accountEmail, blocked, scopes, brands, grantDayOptions } = props
  const [selectedScopes, setSelectedScopes] = useState<string[]>(props.requestedScopes)
  const [restrictBrands, setRestrictBrands] = useState(false)
  const [selectedBrands, setSelectedBrands] = useState<string[]>([])
  const [grantDays, setGrantDays] = useState(props.defaultGrantDays)
  const [error, setError] = useState<string | null>(null)
  const [pending, startTransition] = useTransition()

  const toggle = (list: string[], set: (v: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : [...list, id])

  function follow(result: ConsentResult) {
    if ('redirectTo' in result) window.location.assign(result.redirectTo)
    else setError(result.error)
  }

  const allow = () =>
    startTransition(async () => {
      setError(null)
      follow(
        await approveConsent({
          request,
          scopes: selectedScopes,
          brandUuids: restrictBrands ? selectedBrands : null,
          grantDays,
        }),
      )
    })

  const deny = () =>
    startTransition(async () => {
      setError(null)
      follow(await denyConsent(request))
    })

  const canAllow = !blocked && selectedScopes.length > 0 && (!restrictBrands || selectedBrands.length > 0)

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900 dark:text-gray-100">
          Connect <span className="break-words">{appName}</span> to Newsworthy
        </h1>
        <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
          This app is asking to use the Newsworthy MCP server as <strong>{accountEmail}</strong>. After you approve, you&apos;ll be sent back
          to <strong className="break-all">{redirectHost}</strong>
          {appUri ? (
            <>
              {' '}(app site: <span className="break-all">{appUri}</span>)
            </>
          ) : null}
          .
        </p>
        <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
          Only continue if you started this connection yourself and recognize where you&apos;re being sent.
        </p>
      </div>

      {blocked ? (
        <div className="p-3 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 rounded-lg text-sm text-amber-800 dark:text-amber-300">
          {blocked}
        </div>
      ) : (
        <>
          <div>
            <Label className="mb-1.5 block">What this app may do</Label>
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
              <p className="mt-2 flex gap-1.5 text-xs text-amber-700 dark:text-amber-400">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                This app will be able to send press releases to editors without stakeholder approval, spending credits.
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
                Otherwise the app can reach every brand in your account, including ones it creates.
              </p>
            )}
          </div>

          <div>
            <Label className="mb-1.5 block">Stay connected for</Label>
            <div className="flex flex-wrap gap-2">
              {grantDayOptions.map((d) => (
                <Button key={d} type="button" size="sm" variant={grantDays === d ? 'default' : 'outline'} onClick={() => setGrantDays(d)}>
                  {d} days
                </Button>
              ))}
            </div>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              You can disconnect the app at any time in Settings → MCP Access.
            </p>
          </div>
        </>
      )}

      {error && (
        <div className="p-3 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg text-sm text-red-700 dark:text-red-400">
          {error}
        </div>
      )}

      <div className="flex justify-end gap-2">
        <Button variant="outline" onClick={deny} disabled={pending}>
          {blocked ? 'Go back' : 'Deny'}
        </Button>
        {!blocked && (
          <Button onClick={allow} disabled={pending || !canAllow}>
            {pending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Allow
          </Button>
        )}
      </div>
    </div>
  )
}
