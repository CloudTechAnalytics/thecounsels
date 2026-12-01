// ============================================================================
// Edge Function: growth-webchat   (Counsel Growth AI — Phase 3, migration 0218)
//
// The chat on The Counsel's public website. Anonymous visitors, so:
//  * Only answers from PUBLISHED, customer-facing knowledge (never objection
//    notes, templates or scripts) — growth.search_knowledge_public.
//  * Rule-based by default; AI only if Growth Settings > Website chat > "Use
//    AI" is on AND an AI provider is configured — same guardrails as the
//    internal assistant (knowledge only, figures checked, fallback).
//  * Origin allow-list, per-chat / per-IP rate limits, message length cap,
//    honeypot field. IPs and chat tokens are stored only as salted hashes.
//  * Contact details only with an explicit consent tick; they become a lead,
//    a consent record, a follow-up and (if asked) a demo request, and the
//    team gets an email.
//  * Ships OFF: growth.settings.webchat.enabled must be turned on.
//
// Actions (POST JSON): config | message | contact
// Deploy:  supabase functions deploy growth-webchat --no-verify-jwt
// ============================================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.46.1'
import {
  type AiSettings,
  type Hit,
  type Provider,
  GUARD,
  aiConfigured,
  callAi,
  isAnswer,
  knowledgeBlock,
  ruleAnswer,
  unsupportedNumber,
} from '../_shared/growth-knowledge.ts'

type WebchatSettings = {
  enabled: boolean
  greeting: string
  use_ai: boolean
  notify_email: string | null
  allowed_origins: string[]
}

const SUGGESTIONS = ['What does it cost?', 'What can it do?', 'Is there a free trial?']

async function sha256(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

Deno.serve(async (req: Request) => {
  const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!
  const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
  const admin = createClient(SUPABASE_URL, SERVICE, { auth: { autoRefreshToken: false, persistSession: false } })
  const g = admin.schema('growth')

  const { data: st } = await g.from('settings').select('webchat, ai').single()
  const w = (st?.webchat ?? { enabled: false, allowed_origins: [] }) as WebchatSettings
  const origin = req.headers.get('Origin') ?? ''
  const allowed = (w.allowed_origins ?? []).includes(origin)
  const cors: Record<string, string> = allowed
    ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type', 'Access-Control-Allow-Methods': 'POST, OPTIONS', Vary: 'Origin' }
    : { Vary: 'Origin' }
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

  if (req.method === 'OPTIONS') return new Response(allowed ? 'ok' : 'forbidden', { status: allowed ? 200 : 403, headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  if (!allowed) return json({ error: 'Origin not allowed' }, 403)

  let body: Record<string, unknown> = {}
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Invalid JSON' }, 400)
  }
  const action = String(body.action ?? '')

  if (action === 'config') return json({ enabled: Boolean(w.enabled), greeting: w.greeting, suggestions: SUGGESTIONS })
  if (!w.enabled) return json({ error: 'Chat is not available right now.' }, 503)

  // Identify the chat by a hash of the visitor's random token, and the IP by a salted hash.
  const token = String(body.token ?? '')
  if (!/^[a-f0-9-]{20,64}$/i.test(token)) return json({ error: 'Invalid session' }, 400)
  const salt = SERVICE.slice(-16)
  const tokenHash = await sha256(`${salt}:${token}`)
  const ip = (req.headers.get('x-forwarded-for') ?? '').split(',')[0].trim()
  const ipHash = ip ? await sha256(`${salt}:ip:${ip}`) : null
  const page = String(body.page ?? '').slice(0, 300)

  const { data: existing } = await g.from('webchat_sessions').select('id, message_count, status').eq('token_hash', tokenHash).maybeSingle()

  const limited = await g.rpc('webchat_rate_check', { p_ip_hash: ipHash, p_session: existing?.id ?? null })
  if (limited.data) return json({ error: limited.data }, 429)

  let sessionId = existing?.id as string | undefined
  if (!sessionId) {
    const { data: created, error } = await g
      .from('webchat_sessions')
      .insert({
        token_hash: tokenHash,
        ip_hash: ipHash,
        user_agent: (req.headers.get('user-agent') ?? '').slice(0, 300),
        first_page: page,
        last_page: page,
        referrer: String(body.referrer ?? '').slice(0, 300) || null,
      })
      .select('id')
      .single()
    if (error || !created) return json({ error: 'Could not start the chat' }, 500)
    sessionId = created.id
  }

  // ── A visitor message ──────────────────────────────────────────────────────
  if (action === 'message') {
    const text = String(body.text ?? '').trim()
    if (!text) return json({ error: 'Type a message' }, 400)
    if (text.length > 1000) return json({ error: 'Please keep messages under 1,000 characters.' }, 400)

    await g.from('webchat_messages').insert({ session_id: sessionId, role: 'visitor', body: text })

    const { data: hitsRaw } = await g.rpc('search_knowledge_public', { p_query: text, p_limit: 5 })
    const hits = (hitsRaw ?? []) as Hit[]
    const raw = ruleAnswer(text, hits)
    const rb = isAnswer(raw) ? raw : null
    let reply = rb?.text ?? ''
    let provider: Provider = 'rule_based'
    let note: string | null = null

    const ai = { provider: 'rule_based', fallback: 'rule_based', daily_limit: 200, timeout_ms: 15000, share_lead_details: false, model: null, ollama_url: null, ...(st?.ai ?? {}) } as AiSettings
    if (w.use_ai && hits.length && aiConfigured(ai.provider, ai).ok) {
      const startOfDay = new Date(Date.now() - (Date.now() % 86_400_000)).toISOString()
      const { count } = await g.from('agent_runs').select('id', { count: 'exact', head: true }).neq('provider', 'rule_based').gte('created_at', startOfDay)
      if ((count ?? 0) < ai.daily_limit) {
        try {
          const out = await callAi(ai.provider as Exclude<Provider, 'rule_based'>, { ...ai, timeout_ms: Math.min(ai.timeout_ms, 15000) },
            GUARD.replace('the internal sales assistant', 'the website assistant') +
              '\n- You are talking to a visitor on the public website. Be brief (2-4 sentences). Never discuss other customers, internal notes or discounts.',
            `${knowledgeBlock(hits.slice(0, 3))}\n\n<question>\n${text}\n</question>\n\nAnswer the visitor using only the knowledge.`)
          const bad = unsupportedNumber(out, hits.map((h) => h.body).join('\n'))
          if (out && !out.includes('NO_ANSWER') && !bad) {
            reply = out
            provider = ai.provider
          } else {
            note = bad ? `AI figure "${bad}" not in knowledge` : 'AI had no answer'
          }
        } catch (e) {
          note = e instanceof Error ? e.message : String(e)
        }
      }
    }

    const unknown = !reply
    if (unknown) {
      reply = "I'm not sure about that one, and I'd rather not guess. Leave your name and email and someone from our team will reply to you directly."
    } else {
      reply += '\n\nWould you like to start a free 30-day trial (no card needed), book a short demo, or ask something else?'
    }

    await g.from('webchat_messages').insert({ session_id: sessionId, role: 'bot', body: reply.slice(0, 4000), meta: { provider, sources: (rb?.sources ?? hits.slice(0, 3)).map((h) => h.id), note } })
    await g.from('webchat_sessions').update({ message_count: (existing?.message_count ?? 0) + 1, last_message_at: new Date().toISOString(), last_page: page }).eq('id', sessionId)
    await g.from('agent_runs').insert({
      task: 'webchat', provider, model: provider === 'rule_based' ? null : ai.model, status: unknown ? 'no_answer' : note ? 'fallback' : 'ok',
      input: text.slice(0, 2000), output: reply.slice(0, 4000), sources: (rb?.sources ?? []).map((h) => h.id), error: note, user_id: null,
    })
    return json({ reply, offer_contact: unknown, suggestions: unknown ? [] : SUGGESTIONS })
  }

  // ── The visitor leaves their details ───────────────────────────────────────
  if (action === 'contact') {
    const f = (body.form ?? {}) as Record<string, unknown>
    if (String(f.website ?? '')) return json({ ok: true }) // honeypot: bots fill hidden fields
    const str = (k: string, max: number) => String(f[k] ?? '').trim().slice(0, max)
    const form = {
      name: str('name', 200),
      email: str('email', 254),
      firm: str('firm', 200),
      phone: str('phone', 40),
      role: str('role', 120),
      size_band: str('size_band', 10),
      need: str('need', 500),
      preferred_time: str('preferred_time', 200),
      wants_demo: Boolean(f.wants_demo),
      wants_human: Boolean(f.wants_human),
      consent: f.consent === true,
      page,
    }
    if (!form.consent) return json({ error: 'Please tick the box to agree to us contacting you.' }, 400)
    if (!form.name) return json({ error: 'Please add your name.' }, 400)
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(form.email)) return json({ error: 'Please check your email address.' }, 400)

    const { data: res, error } = await g.rpc('capture_web_lead', { p_session: sessionId, p: form })
    if (error) {
      console.error('capture_web_lead', error)
      return json({ error: 'Sorry, we could not save your details. Please email cloudtechanalytics.consultant@gmail.com.' }, 500)
    }
    const kind = form.wants_demo ? 'a demo request' : form.wants_human ? 'a request to talk to someone' : 'an enquiry'
    const thanks = form.wants_demo
      ? `Thank you, ${form.name.split(' ')[0]}. We'll email you shortly to agree a time for your demo.`
      : `Thank you, ${form.name.split(' ')[0]}. Someone from our team will get back to you by email soon.`
    await g.from('webchat_messages').insert({ session_id: sessionId, role: 'system', body: `Visitor left their details (${kind}).` })
    await g.from('webchat_messages').insert({ session_id: sessionId, role: 'bot', body: thanks })

    // Tell the team (internal notification to our own inbox).
    const RESEND = Deno.env.get('RESEND_API_KEY')
    if (RESEND && w.notify_email) {
      const site = (Deno.env.get('SITE_URL') ?? 'https://thecounsels.org').replace(/\/$/, '')
      const leadUrl = `${site}/platform/growth/leads/${(res as { lead_id: string }).lead_id}`
      const rows = [
        ['Name', form.name], ['Email', form.email], ['Firm', form.firm], ['Phone', form.phone], ['Role', form.role],
        ['Firm size', form.size_band], ['Needs', form.need], ['Preferred demo time', form.preferred_time], ['Page', page],
      ].filter(([, v]) => v)
      const { data: s2 } = await g.from('settings').select('outreach').single()
      const from = (s2?.outreach as { from?: string } | null)?.from ?? 'The Counsel <notifications@thecounsels.org>'
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from,
          to: [w.notify_email],
          reply_to: [form.email],
          subject: `Website chat: ${kind} from ${form.name}${form.firm ? ` (${form.firm})` : ''}`,
          html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.5"><p><b>${esc(kind[0].toUpperCase() + kind.slice(1))}</b> from the website chat.</p><table>${rows
            .map(([k, v]) => `<tr><td style="color:#666;padding-right:12px">${esc(k)}</td><td>${esc(v)}</td></tr>`)
            .join('')}</table><p><a href="${leadUrl}">Open the lead in Counsel Growth</a>. Reply to this email to answer them directly.</p></div>`,
        }),
      }).catch((e) => console.error('notify failed', e))
    }
    return json({ ok: true, reply: thanks })
  }

  return json({ error: 'Unknown action' }, 400)
})
