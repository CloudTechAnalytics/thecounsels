// ============================================================================
// Edge Function: growth-email-events   (Counsel Growth AI — migration 0219)
//
// Receives Resend webhooks (delivered / bounced / complained / opened) and
// records them with growth.record_email_event. Hard bounces and spam
// complaints add the address to the do-not-contact list automatically, which
// protects the thecounsels.org sending reputation.
//
// Webhooks are signed by Resend with Svix; requests without a valid signature
// are rejected.
//
// Setup (once): Resend dashboard > Webhooks > Add endpoint
//   URL:    https://<project>.supabase.co/functions/v1/growth-email-events
//   Events: email.delivered, email.bounced, email.complained (email.opened optional)
//   Then:   supabase secrets set RESEND_WEBHOOK_SECRET=whsec_...
// Deploy:  supabase functions deploy growth-email-events --no-verify-jwt
// ============================================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.46.1'

async function verifySvix(secret: string, id: string, timestamp: string, body: string, signatures: string): Promise<boolean> {
  const ts = Number(timestamp)
  if (!Number.isFinite(ts) || Math.abs(Date.now() / 1000 - ts) > 300) return false // 5-minute replay window
  const keyBytes = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), (c) => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${timestamp}.${body}`))
  const expected = btoa(String.fromCharCode(...new Uint8Array(sig)))
  return signatures.split(' ').some((s) => {
    const [, v] = s.split(',')
    if (!v || v.length !== expected.length) return false
    let diff = 0
    for (let i = 0; i < v.length; i++) diff |= v.charCodeAt(i) ^ expected.charCodeAt(i)
    return diff === 0
  })
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return new Response('Method not allowed', { status: 405 })
  const secret = Deno.env.get('RESEND_WEBHOOK_SECRET')
  if (!secret) return new Response('Webhook secret not configured', { status: 503 })

  const body = await req.text()
  const id = req.headers.get('svix-id') ?? ''
  const ts = req.headers.get('svix-timestamp') ?? ''
  const sigs = req.headers.get('svix-signature') ?? ''
  if (!id || !ts || !sigs || !(await verifySvix(secret, id, ts, body, sigs))) {
    return new Response('Invalid signature', { status: 401 })
  }

  let event: { type?: string; data?: { email_id?: string; to?: string[] | string } }
  try {
    event = JSON.parse(body)
  } catch {
    return new Response('Bad JSON', { status: 400 })
  }
  const type = String(event.type ?? '')
  if (!type.startsWith('email.')) return new Response('ignored', { status: 200 })
  const to = Array.isArray(event.data?.to) ? event.data?.to[0] : event.data?.to

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error } = await admin.schema('growth').rpc('record_email_event', {
    p_event_id: id,
    p_type: type,
    p_message_id: event.data?.email_id ?? null,
    p_email: to ?? null,
    p_payload: event,
  })
  if (error) {
    console.error('record_email_event', error)
    return new Response('error', { status: 500 }) // Resend retries
  }
  return new Response('ok', { status: 200 })
})
