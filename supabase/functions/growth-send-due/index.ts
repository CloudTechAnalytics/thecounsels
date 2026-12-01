// ============================================================================
// Edge Function: growth-send-due   (Counsel Growth AI — migration 0215)
//
// Sends follow-up emails that are due and marked "send automatically".
// Called every 5 minutes by pg_cron (growth.trigger_send_due) with the
// service-role key. All the safety lives in the database:
//   growth.claim_due_emails  — master switch, daily cap, do-not-contact
//                              re-check, FOR UPDATE SKIP LOCKED claiming
//   growth.mark_email_sent   — marks done + records the email on the lead
//   growth.mark_email_failed — keeps the error; retried up to 3 times
//
// Optional body { "preview_to": "you@example.com", "followup_ids": [...] }
// sends the given follow-ups' emails to preview_to with "[PREVIEW]" in the
// subject and changes nothing (no claim, no status change). Service role only.
//
// Deploy:  supabase functions deploy growth-send-due --no-verify-jwt
//   (pg_cron calls it with the legacy service key, same as check-resource-usage)
// Secrets: RESEND_API_KEY (already set). Sender / reply-to / cap / on-off
//          switch are in growth.settings.outreach, editable in Growth Settings.
// ============================================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.46.1'
import { unsubscribeLinks } from '../_shared/unsubscribe.ts'

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })
}

function esc(s: string): string {
  return s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)
}

/** Plain text → simple, personal-looking HTML (paragraphs, line breaks, links). */
function toHtml(text: string): string {
  const paras = text.trim().split(/\n{2,}/).map((p) =>
    esc(p)
      .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#8a6a2f">$1</a>')
      .replace(/\n/g, '<br>'),
  )
  return `<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.6;color:#222;max-width:600px">${paras
    .map((p) => `<p style="margin:0 0 14px">${p}</p>`)
    .join('')}</div>`
}

type Due = {
  id: string
  email_to: string
  email_subject: string
  email_body: string
  sender: string
  reply_to: string | null
  campaign_id?: string | null
}

async function send(apiKey: string, d: Pick<Due, 'email_to' | 'email_subject' | 'email_body' | 'sender' | 'reply_to' | 'campaign_id'>) {
  // Every automatic email gets a one-click unsubscribe header (Gmail/Yahoo
  // bulk-sender rules); campaign emails also get a visible unsubscribe line.
  const links = await unsubscribeLinks(d.email_to)
  const body = d.campaign_id
    ? `${d.email_body.trim()}\n\n--\nDon't want emails from The Counsel? Unsubscribe: ${links.page}`
    : d.email_body
  const listUnsub = [`<${links.oneClick}>`, d.reply_to ? `<mailto:${d.reply_to}?subject=unsubscribe>` : null].filter(Boolean).join(', ')
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: d.sender,
      to: [d.email_to],
      subject: d.email_subject,
      text: body,
      html: toHtml(body),
      ...(d.reply_to ? { reply_to: [d.reply_to] } : {}),
      headers: { 'List-Unsubscribe': listUnsub, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
    }),
  })
  const text = await res.text()
  if (!res.ok) return { ok: false as const, error: `Resend ${res.status}: ${text.slice(0, 300)}` }
  let id = ''
  try {
    id = JSON.parse(text).id ?? ''
  } catch {
    /* ignore */
  }
  return { ok: true as const, id }
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
  const SERVICE_ROLE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const PG_NET_KEY = Deno.env.get('PG_NET_SERVICE_KEY')
  const RESEND_API_KEY = Deno.env.get('RESEND_API_KEY')

  const auth = req.headers.get('Authorization')
  const authorized = auth === `Bearer ${SERVICE_ROLE}` || (PG_NET_KEY && auth === `Bearer ${PG_NET_KEY}`)
  if (!authorized) return json({ error: 'Not authorized' }, 401)
  if (!RESEND_API_KEY) return json({ error: 'RESEND_API_KEY is not set' }, 500)

  const admin = createClient(SUPABASE_URL, SERVICE_ROLE, { auth: { autoRefreshToken: false, persistSession: false } })
  const g = admin.schema('growth')

  let body: { preview_to?: string; followup_ids?: string[] } = {}
  try {
    body = await req.json()
  } catch {
    /* empty body is the normal cron call */
  }

  // ── Preview: send copies to one address, change nothing ──────────────────
  if (body.preview_to) {
    const ids = body.followup_ids ?? []
    if (!ids.length) return json({ error: 'followup_ids is required for a preview' }, 400)
    const { data: s } = await g.from('settings').select('outreach').single()
    const o = (s?.outreach ?? {}) as { from?: string; reply_to?: string }
    const { data: rows, error } = await g.from('followups').select('id, email_to, email_subject, email_body, campaign_id').in('id', ids)
    if (error) return json({ error: error.message }, 500)
    const results = []
    for (const r of rows ?? []) {
      const out = await send(RESEND_API_KEY, {
        email_to: body.preview_to,
        email_subject: `[PREVIEW for ${r.email_to}] ${r.email_subject}`,
        email_body: r.email_body,
        sender: o.from ?? 'The Counsel <notifications@thecounsels.org>',
        reply_to: o.reply_to ?? null,
        campaign_id: r.campaign_id,
      })
      results.push({ id: r.id, ...out })
    }
    return json({ preview: true, results })
  }

  // ── Normal run ────────────────────────────────────────────────────────────
  const { data: due, error } = await g.rpc('claim_due_emails', { p_limit: 20 })
  if (error) {
    console.error('claim_due_emails failed', error)
    return json({ error: error.message }, 500)
  }
  let sent = 0
  let failed = 0
  for (const d of (due ?? []) as Due[]) {
    const out = await send(RESEND_API_KEY, d)
    if (out.ok) {
      const { error: e } = await g.rpc('mark_email_sent', { p_id: d.id, p_provider_id: out.id })
      if (e) console.error('mark_email_sent failed', d.id, e)
      sent++
    } else {
      await g.rpc('mark_email_failed', { p_id: d.id, p_error: out.error })
      console.error('send failed', d.id, out.error)
      failed++
    }
    // Stay well under Resend's rate limit.
    await new Promise((r) => setTimeout(r, 600))
  }
  return json({ ok: true, claimed: (due ?? []).length, sent, failed })
})
