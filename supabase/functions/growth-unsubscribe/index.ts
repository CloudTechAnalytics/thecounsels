// ============================================================================
// Edge Function: growth-unsubscribe   (Counsel Growth AI — migration 0219)
//
// Two callers, both carrying ?e=<encoded email>&t=<signature>:
//  * Mail providers' one-click unsubscribe (RFC 8058): POST with the form body
//    "List-Unsubscribe=One-Click" straight to this URL.
//  * The /unsubscribe page on thecounsels.org: POST { e, t } as JSON after the
//    person clicks the button (so link scanners that only GET never unsubscribe).
// A valid signature adds the address to the suppression list, flags the
// contact and cancels anything still scheduled to them.
//
// Deploy:  supabase functions deploy growth-unsubscribe --no-verify-jwt
// ============================================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.46.1'
import { decodeEmail, verifyEmail } from '../_shared/unsubscribe.ts'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'content-type, apikey, authorization, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Use the button on the unsubscribe page.' }, 405)

  const url = new URL(req.url)
  let e = url.searchParams.get('e') ?? ''
  let t = url.searchParams.get('t') ?? ''
  let source = 'one-click'
  if ((req.headers.get('content-type') ?? '').includes('application/json')) {
    try {
      const b = await req.json()
      e = String(b.e ?? e)
      t = String(b.t ?? t)
      source = 'unsubscribe page'
    } catch {
      /* fall through */
    }
  }
  if (!e || !t || e.length > 500 || t.length > 64) return json({ error: 'This unsubscribe link is incomplete.' }, 400)

  let email = ''
  try {
    email = decodeEmail(e)
  } catch {
    return json({ error: 'This unsubscribe link is not valid.' }, 400)
  }
  if (!(await verifyEmail(email, t))) return json({ error: 'This unsubscribe link is not valid.' }, 400)

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { autoRefreshToken: false, persistSession: false },
  })
  const { error } = await admin.schema('growth').rpc('unsubscribe_email', { p_email: email, p_source: source })
  if (error) {
    console.error('unsubscribe_email', error)
    return json({ error: 'Something went wrong. Please reply STOP to the email instead.' }, 500)
  }
  return json({ ok: true, email })
})
