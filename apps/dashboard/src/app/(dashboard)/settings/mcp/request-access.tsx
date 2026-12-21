'use client'

import { useState } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { Label } from '@/components/ui/label'
import { CheckCircle2, Clock, Loader2 } from 'lucide-react'

type State = 'pending' | 'declined' | 'none'

// Advanced AI Tools → Request MCP Access. Shown on /settings/mcp until an admin turns
// MCP on for the account.
export function RequestAccess({
  initialState,
  initialRequestedAt,
  noteMax,
}: {
  initialState: State
  initialRequestedAt: string | null
  noteMax: number
}) {
  const [state, setState] = useState<State>(initialState)
  const [requestedAt, setRequestedAt] = useState(initialRequestedAt)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/mcp/access-request', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(data.error || 'Something went wrong. Please try again.')
        return
      }
      if (data.state === 'enabled') {
        window.location.reload()
        return
      }
      setState('pending')
      setRequestedAt(data.requestedAt ?? new Date().toISOString())
    } catch {
      setError('Something went wrong. Please try again.')
    } finally {
      setBusy(false)
    }
  }

  if (state === 'pending') {
    return (
      <Card id="request-access" className="scroll-mt-20 border-green-200 dark:border-green-900">
        <CardContent className="py-6 flex items-start gap-3">
          <Clock className="h-5 w-5 text-green-600 dark:text-green-400 shrink-0 mt-0.5" />
          <div className="space-y-1 text-sm">
            <p className="font-medium text-gray-900 dark:text-gray-100">Your request is with the Newsworthy team</p>
            <p className="text-gray-600 dark:text-gray-400">
              Requested{requestedAt ? ` on ${new Date(requestedAt).toLocaleDateString()}` : ''}. We&apos;ll email you when MCP access is
              on. Meanwhile, the{' '}
              <a href="/settings/mcp/docs" className="text-blue-600 dark:text-blue-400 hover:underline">documentation</a> shows how to
              connect each AI tool.
            </p>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card id="request-access" className="scroll-mt-20">
      <CardHeader>
        <CardTitle>Request MCP access</CardTitle>
        <CardDescription>
          MCP access is turned on by the Newsworthy team. Ask for it here and we&apos;ll email you when it&apos;s ready.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {state === 'declined' && (
          <p className="text-amber-700 dark:text-amber-400">
            Your last request wasn&apos;t approved. You can ask again; telling us how you plan to use it helps.
          </p>
        )}
        <ul className="space-y-1.5 text-gray-600 dark:text-gray-400">
          {[
            'Connect ChatGPT, Claude, Grok, Cursor and other AI tools to your account',
            'Let them set up brands, upload images and draft press releases',
            'Every submitted release is still reviewed by a Newsworthy editor',
            'Approval also turns on Agency Features for your account',
          ].map((t) => (
            <li key={t} className="flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-green-600 dark:text-green-400 shrink-0 mt-0.5" />
              {t}
            </li>
          ))}
        </ul>
        <div className="space-y-1.5">
          <Label htmlFor="mcp-request-note">How will you use it? (optional)</Label>
          <Textarea
            id="mcp-request-note"
            value={note}
            maxLength={noteMax}
            rows={3}
            placeholder="For example: our agency drafts releases for 12 clients in ChatGPT and wants to submit them directly."
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        {error && <p className="text-red-600 dark:text-red-400">{error}</p>}
        <Button onClick={submit} disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
          Request access
        </Button>
      </CardContent>
    </Card>
  )
}
