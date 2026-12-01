// ============================================================================
// Edge Function: platform-task-notify   (migration 0223 — platform team tasks)
//
// Emails the right person when a task is given, finished, or commented on:
//   assigned -> the assignee          done    -> whoever gave the task
//   comment  -> the other person on the task (assignee <-> creator)
// Nobody is emailed about their own action. Called by the signed-in staff
// member's browser right after the change; the caller must be platform staff
// and every read goes through their own (RLS-scoped) session.
//
// Deploy:  supabase functions deploy platform-task-notify   (JWT verified)
// Secrets: RESEND_API_KEY (already set), optional RESEND_FROM_EMAIL, SITE_URL.
// ============================================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.46.1'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}
const json = (b: unknown, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } })
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string)

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)
  const auth = req.headers.get('Authorization')
  if (!auth) return json({ error: 'Missing authorization' }, 401)

  const caller = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } })
  const { data: u } = await caller.auth.getUser()
  if (!u.user) return json({ error: 'Not authenticated' }, 401)
  const { data: ok } = await caller.schema('growth').rpc('can_use_tasks')
  if (!ok) return json({ error: 'Platform staff only' }, 403)

  let body: { task_id?: string; event?: 'assigned' | 'done' | 'comment'; comment?: string } = {}
  try {
    body = await req.json()
  } catch {
    return json({ error: 'Invalid JSON' }, 400)
  }
  if (!body.task_id || !body.event) return json({ error: 'task_id and event are required' }, 400)

  const { data: task } = await caller.schema('growth').from('tasks').select('id, title, description, due_at, priority, assignee_id, created_by').eq('id', body.task_id).maybeSingle()
  if (!task) return json({ error: 'Task not found' }, 404)

  const me = u.user.id
  const to = body.event === 'assigned' ? task.assignee_id : body.event === 'done' ? task.created_by : me === task.assignee_id ? task.created_by : task.assignee_id
  if (!to || to === me) return json({ ok: true, skipped: 'nobody else to tell' })

  const { data: people } = await caller.from('profiles').select('id, full_name, email').in('id', [to, me])
  const recipient = people?.find((p) => p.id === to)
  const actor = people?.find((p) => p.id === me)
  if (!recipient?.email) return json({ ok: true, skipped: 'recipient has no email' })

  const RESEND = Deno.env.get('RESEND_API_KEY')
  if (!RESEND) return json({ ok: true, skipped: 'email not configured' })
  const who = actor?.full_name || actor?.email || 'A colleague'
  const site = (Deno.env.get('SITE_URL') ?? 'https://thecounsels.org').replace(/\/$/, '')
  const link = `${site}/platform/tasks?task=${task.id}`
  const subject =
    body.event === 'assigned' ? `New task from ${who}: ${task.title}` : body.event === 'done' ? `Done: ${task.title}` : `${who} commented on "${task.title}"`
  const lines = [
    body.event === 'assigned' ? `${who} has given you a task on The Counsel platform.` : body.event === 'done' ? `${who} has finished a task you gave.` : `${who} wrote: “${(body.comment ?? '').slice(0, 1000)}”`,
    `<b>${esc(task.title)}</b>`,
    task.description && body.event === 'assigned' ? esc(task.description).replace(/\n/g, '<br>') : '',
    task.due_at && body.event === 'assigned' ? `Due: ${new Date(task.due_at).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' })}` : '',
    `<a href="${link}">Open the task</a>`,
  ].filter(Boolean)

  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      from: Deno.env.get('RESEND_FROM_EMAIL') ?? 'The Counsel <notifications@thecounsels.org>',
      to: [recipient.email],
      subject,
      html: `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">${lines.map((l) => `<p style="margin:0 0 12px">${l}</p>`).join('')}</div>`,
    }),
  })
  if (!res.ok) return json({ ok: false, error: `Email failed (${res.status})` }, 200)
  return json({ ok: true })
})
