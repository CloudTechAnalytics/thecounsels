import * as React from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CounselMark } from '@/shared/components/counsel-mark'
import { Button } from '@/shared/components/ui/button'
import { env } from '@/shared/config/env'

/** Public page behind the unsubscribe link in Counsel Growth emails. */
export function UnsubscribePage() {
  const [params] = useSearchParams()
  const e = params.get('e') ?? ''
  const t = params.get('t') ?? ''
  const [state, setState] = React.useState<'idle' | 'busy' | 'done' | 'error'>('idle')
  const [message, setMessage] = React.useState('')
  const email = React.useMemo(() => {
    try {
      const pad = e.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((e.length + 3) % 4)
      return new TextDecoder().decode(Uint8Array.from(atob(pad), (c) => c.charCodeAt(0)))
    } catch {
      return ''
    }
  }, [e])

  const submit = async () => {
    setState('busy')
    try {
      const res = await fetch(`${env.supabaseUrl}/functions/v1/growth-unsubscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: env.supabaseAnonKey },
        body: JSON.stringify({ e, t }),
      })
      const j = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(j.error ?? 'Something went wrong.')
      setState('done')
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Something went wrong.')
      setState('error')
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-sm">
        <div className="mx-auto mb-5 w-fit"><CounselMark /></div>
        {!e || !t || !email ? (
          <>
            <h1 className="font-display text-2xl font-semibold">Link not complete</h1>
            <p className="mt-2 text-sm text-muted-foreground">Please use the full link from the email, or reply STOP to the email and we will remove you.</p>
          </>
        ) : state === 'done' ? (
          <>
            <h1 className="font-display text-2xl font-semibold">You're unsubscribed</h1>
            <p className="mt-2 text-sm text-muted-foreground">We won't email <b>{email}</b> about The Counsel again. Sorry for the bother.</p>
          </>
        ) : (
          <>
            <h1 className="font-display text-2xl font-semibold">Unsubscribe</h1>
            <p className="mt-2 text-sm text-muted-foreground">Stop all emails from The Counsel to <b>{email}</b>?</p>
            {state === 'error' && <p className="mt-3 text-sm text-destructive">{message}</p>}
            <Button className="mt-6 w-full" loading={state === 'busy'} onClick={submit}>Unsubscribe</Button>
          </>
        )}
        <Link to="/welcome" className="mt-6 inline-block text-xs text-muted-foreground hover:underline">thecounsels.org</Link>
      </div>
    </main>
  )
}
