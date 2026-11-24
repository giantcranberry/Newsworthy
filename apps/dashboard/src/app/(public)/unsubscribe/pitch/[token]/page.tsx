import type { Metadata } from 'next'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { verifyUnsubscribeToken } from '@/lib/pitch-sender'
import { brandNameAndUuid, getPitchSend } from '@/lib/pitch-suppressions'

export const metadata: Metadata = {
  title: 'Unsubscribe - Newsworthy',
  robots: { index: false, follow: false },
}

function maskEmail(email: string) {
  const [local, domain] = email.split('@')
  if (!domain) return email
  return `${local.slice(0, 2)}${'•'.repeat(Math.max(1, local.length - 2))}@${domain}`
}

export default async function PitchUnsubscribePage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>
  searchParams: Promise<{ done?: string }>
}) {
  const { token } = await params
  const { done } = await searchParams
  const sendId = verifyUnsubscribeToken(token)
  const send = sendId ? await getPitchSend(sendId) : null
  const brand = send ? await brandNameAndUuid(send.companyId) : null
  const brandName = brand?.name || 'this brand'

  let body: React.ReactNode
  if (!send) {
    body = (
      <CardHeader>
        <CardTitle>This link isn&apos;t valid</CardTitle>
        <CardDescription>It may have been copied incompletely. Use the unsubscribe link in the email you received.</CardDescription>
      </CardHeader>
    )
  } else if (done === 'brand' || done === 'all') {
    body = (
      <CardHeader>
        <CardTitle>You&apos;re unsubscribed</CardTitle>
        <CardDescription>
          {done === 'brand'
            ? `${maskEmail(send.email)} won't receive more press releases from ${brandName}.`
            : `${maskEmail(send.email)} won't receive more press releases sent through Newsworthy.`}
        </CardDescription>
      </CardHeader>
    )
  } else {
    const action = `/api/pitch/unsubscribe/${token}`
    body = (
      <>
        <CardHeader>
          <CardTitle>Unsubscribe {maskEmail(send.email)}</CardTitle>
          <CardDescription>Choose which press release emails to stop.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <form action={action} method="post">
            <input type="hidden" name="scope" value="brand" />
            <Button type="submit" variant="outline" className="w-full whitespace-normal h-auto py-2">
              Stop emails from {brandName}
            </Button>
          </form>
          <form action={action} method="post">
            <input type="hidden" name="scope" value="all" />
            <Button type="submit" className="w-full whitespace-normal h-auto py-2">
              Stop all press release emails sent through Newsworthy
            </Button>
          </form>
        </CardContent>
      </>
    )
  }

  return (
    <main className="min-h-screen bg-muted/40 flex items-center justify-center p-4">
      <Card className="w-full max-w-md">{body}</Card>
    </main>
  )
}
