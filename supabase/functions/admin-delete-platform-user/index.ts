// ============================================================================
// Edge Function: admin-delete-platform-user
// Permanently deletes a CloudTech platform staff account (login included).
//
//   • Caller must be a full platform admin: is_platform_admin() = owner/admin
//     role or no role (migration 0224). Sales/Support/etc. are refused.
//   • Target must be platform staff (never a law-firm user), not the caller,
//     not a member of any firm, and not the last full platform admin.
//   • Their work is handed to the caller first, so nothing is lost:
//     Growth tasks assigned to them (which would otherwise be deleted with the
//     account), leads they own and their pending follow-ups. Everything else
//     they created stays, with the author shown as removed.
//   • Recorded in the platform audit log.
//
// Deploy:  supabase functions deploy admin-delete-platform-user  (JWT verified)
// ============================================================================
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.46.1'

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })
}

const FULL_ADMIN = (role: string | null) => !role || role === 'owner' || role === 'admin'

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405)

  const authHeader = req.headers.get('Authorization')
  if (!authHeader) return json({ error: 'Missing authorization' }, 401)

  let userId: string | undefined
  try {
    userId = (await req.json())?.userId
  } catch {
    return json({ error: 'Invalid JSON body' }, 400)
  }
  if (!userId) return json({ error: 'userId is required' }, 400)

  const URL_ = Deno.env.get('SUPABASE_URL')!
  const caller = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
  const { data: me } = await caller.auth.getUser()
  if (!me.user) return json({ error: 'Not authenticated' }, 401)
  const { data: isAdmin } = await caller.rpc('is_platform_admin')
  if (!isAdmin) return json({ error: 'Only a platform owner or administrator can delete platform users' }, 403)
  if (userId === me.user.id) return json({ error: 'You cannot delete your own account' }, 400)

  const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, { auth: { autoRefreshToken: false, persistSession: false } })

  const { data: target } = await admin.from('profiles').select('id, full_name, email, is_platform_admin, platform_role').eq('id', userId).maybeSingle()
  if (!target?.is_platform_admin) return json({ error: 'That account is not a platform user' }, 404)

  const { count: firms } = await admin.from('memberships').select('id', { count: 'exact', head: true }).eq('user_id', userId)
  if (firms) return json({ error: 'This person is also a member of a law firm. Remove them from the firm first.' }, 409)

  if (FULL_ADMIN(target.platform_role)) {
    const { data: staff } = await admin.from('profiles').select('id, platform_role').eq('is_platform_admin', true)
    const otherAdmins = (staff ?? []).filter((p) => p.id !== userId && FULL_ADMIN(p.platform_role)).length
    if (otherAdmins === 0) return json({ error: 'This is the last platform administrator and cannot be deleted' }, 409)
  }

  // Hand their work to the admin doing the deleting.
  const g = admin.schema('growth')
  const moved = { tasks: 0, leads: 0, followups: 0 }
  const step = async (label: keyof typeof moved, run: () => PromiseLike<{ count: number | null; error: unknown }>) => {
    const { count, error } = await run()
    if (error) throw new Error(`Could not move their ${label}: ${(error as { message?: string }).message ?? error}`)
    moved[label] = count ?? 0
  }
  try {
    await step('tasks', () => g.from('tasks').update({ assignee_id: me.user!.id }, { count: 'exact' }).eq('assignee_id', userId))
    await step('leads', () => g.from('leads').update({ owner_id: me.user!.id }, { count: 'exact' }).eq('owner_id', userId))
    await step('followups', () => g.from('followups').update({ owner_id: me.user!.id }, { count: 'exact' }).eq('owner_id', userId).eq('status', 'pending'))
  } catch (e) {
    return json({ error: (e as Error).message }, 500)
  }

  const { error: delErr } = await admin.auth.admin.deleteUser(userId)
  if (delErr) return json({ error: `Could not delete the account: ${delErr.message}` }, 500)

  const name = target.full_name ?? target.email ?? userId
  await admin.from('audit_logs').insert({
    organization_id: null,
    actor_id: me.user.id,
    action: 'platform_user.deleted',
    entity_type: 'profile',
    entity_id: userId,
    summary: `Deleted platform user ${name}`,
    metadata: { email: target.email, platform_role: target.platform_role, moved },
    is_platform_action: true,
  })

  return json({ ok: true, moved })
})
