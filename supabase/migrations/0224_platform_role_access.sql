-- 0224 — Platform roles that actually restrict access.
--
-- Until now platform_role was only a label: every platform user (Sales,
-- Support, …) could see and change everything in the Platform console,
-- including Platform Users (so a Sales user could make herself Owner).
-- Worse, profiles had no column guard: ANY signed-in user could update their
-- own profiles.is_platform_admin / platform_role and become platform staff.
--
-- After this migration:
--   * is_platform_staff()      — any platform account (the old meaning).
--   * is_platform_admin()      — FULL administrators only: role owner, admin,
--                                or blank. Every existing policy/RPC that
--                                checks it (firm data via is_org_member,
--                                platform users, plans, settings, org
--                                create/delete, support mode, …) is therefore
--                                owner/admin-only from now on.
--   * platform_can(area)       — full admins, or a limited role whose areas
--                                include `area`. Limited roles get back just
--                                their areas through the policies below.
--
--   sales     : growth, tasks
--   support   : tasks, support, organizations, errors, health
--   developer : tasks, errors, health, audit
--   finance   : tasks, billing, revenue, subscriptions
--
-- Keep src/features/platform/lib/platform-access.ts in step with this map.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create or replace function public.is_platform_staff()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((select p.is_platform_admin from public.profiles p where p.id = auth.uid()), false);
$$;

create or replace function public.platform_role_areas(p_role text)
returns text[]
language sql
immutable
as $$
  select case p_role
    when 'sales'     then array['growth', 'tasks']
    when 'support'   then array['tasks', 'support', 'organizations', 'errors', 'health']
    when 'developer' then array['tasks', 'errors', 'health', 'audit']
    when 'finance'   then array['tasks', 'billing', 'revenue', 'subscriptions']
    else array[]::text[]
  end;
$$;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.is_platform_admin and coalesce(p.platform_role, 'admin') in ('owner', 'admin')
       from public.profiles p where p.id = auth.uid()),
    false);
$$;

create or replace function public.platform_can(p_area text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.is_platform_admin
            and (coalesce(p.platform_role, 'admin') in ('owner', 'admin')
                 or p_area = any(public.platform_role_areas(p.platform_role)))
       from public.profiles p where p.id = auth.uid()),
    false);
$$;

revoke all on function public.is_platform_staff() from public, anon;
revoke all on function public.platform_can(text) from public, anon;
grant execute on function public.is_platform_staff() to authenticated, service_role;
grant execute on function public.platform_can(text) to authenticated, service_role;
grant execute on function public.platform_role_areas(text) to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Nobody can grant themselves platform access by editing their own profile.
-- Only a full platform admin (or the backend with no user session) may change
-- is_platform_admin / platform_role.
-- ---------------------------------------------------------------------------
create or replace function public.guard_profile_platform_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if (new.is_platform_admin is distinct from old.is_platform_admin
      or new.platform_role is distinct from old.platform_role)
     and auth.uid() is not null
     and not public.is_platform_admin() then
    raise exception 'Only a platform owner or administrator can change platform access' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_platform_columns on public.profiles;
create trigger trg_guard_profile_platform_columns
  before update on public.profiles
  for each row execute function public.guard_profile_platform_columns();

-- ---------------------------------------------------------------------------
-- Growth (Sales & Growth pages) and Tasks
-- ---------------------------------------------------------------------------
create or replace function growth.has_access()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.platform_can('growth');
$$;

create or replace function growth.can_use_tasks()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.platform_can('tasks');
$$;
revoke all on function growth.can_use_tasks() from public, anon;
grant execute on function growth.can_use_tasks() to authenticated, service_role;

drop policy tasks_select on growth.tasks;
drop policy tasks_insert on growth.tasks;
drop policy tasks_update on growth.tasks;
drop policy tasks_delete on growth.tasks;
drop policy task_comments_select on growth.task_comments;
drop policy task_comments_insert on growth.task_comments;
drop policy task_comments_delete on growth.task_comments;
create policy tasks_select on growth.tasks for select to authenticated using (growth.can_use_tasks());
create policy tasks_insert on growth.tasks for insert to authenticated with check (growth.can_use_tasks() and created_by = auth.uid());
create policy tasks_update on growth.tasks for update to authenticated using (growth.can_use_tasks()) with check (growth.can_use_tasks());
create policy tasks_delete on growth.tasks for delete to authenticated using (growth.can_use_tasks() and (created_by = auth.uid() or growth.can_admin()));
create policy task_comments_select on growth.task_comments for select to authenticated using (growth.can_use_tasks());
create policy task_comments_insert on growth.task_comments for insert to authenticated with check (growth.can_use_tasks() and author_id = auth.uid());
create policy task_comments_delete on growth.task_comments for delete to authenticated using (growth.can_use_tasks() and author_id = auth.uid());

-- Platform staff can see each other (task assignees, lead owners, comment authors).
create policy profile_select_platform_staff on public.profiles
  for select to authenticated using (is_platform_admin and public.is_platform_staff());

-- ---------------------------------------------------------------------------
-- Limited roles: read access to their areas only (writes stay owner/admin
-- unless an RPC below allows the area).
-- ---------------------------------------------------------------------------
create policy org_select_platform_area on public.organizations
  for select to authenticated
  using (public.platform_can('organizations') or public.platform_can('subscriptions')
         or public.platform_can('billing') or public.platform_can('revenue') or public.platform_can('support'));

create policy subscriptions_select_platform_area on public.subscriptions
  for select to authenticated
  using (public.platform_can('subscriptions') or public.platform_can('billing')
         or public.platform_can('revenue') or public.platform_can('organizations'));

create policy memberships_select_platform_area on public.memberships
  for select to authenticated using (public.platform_can('organizations') or public.platform_can('support'));

create policy profile_select_platform_area on public.profiles
  for select to authenticated using (public.platform_can('organizations') or public.platform_can('support'));

create policy organization_feature_overrides_select_platform_area on public.organization_feature_overrides
  for select to authenticated using (public.platform_can('organizations'));

create policy client_error_logs_select_platform_area on public.client_error_logs
  for select to authenticated using (public.platform_can('errors'));
create policy client_error_logs_delete_platform_area on public.client_error_logs
  for delete to authenticated using (public.platform_can('errors'));

-- Developers: the platform's own audit trail only (never firm activity).
create policy audit_select_platform_area on public.audit_logs
  for select to authenticated using (is_platform_action and public.platform_can('audit'));

create policy support_tickets_insert_platform_area on public.support_tickets
  for insert to authenticated with check (public.platform_can('support'));
create policy support_tickets_delete_platform_area on public.support_tickets
  for delete to authenticated using (public.platform_can('support'));

-- ---------------------------------------------------------------------------
-- RPCs that only need an area, not full admin. The bodies differ slightly
-- between environments, so swap the check in place instead of restating them.
-- ---------------------------------------------------------------------------
do $$
declare
  r record;
  def text;
  m constant jsonb := jsonb_build_object(
    'can_see_support_ticket',        'public.platform_can(''support'')',
    'prepare_ticket_message',        'public.platform_can(''support'')',
    'platform_message_firm',         'public.platform_can(''support'')',
    'platform_resource_usage',       '(public.platform_can(''health'') or public.platform_can(''organizations''))',
    'platform_storage_usage',        '(public.platform_can(''health'') or public.platform_can(''organizations''))',
    'platform_review_manual_payment','public.platform_can(''billing'')'
  );
begin
  for r in
    select p.oid, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname in (select jsonb_object_keys(m))
  loop
    def := pg_get_functiondef(r.oid);
    if position('public.is_platform_admin()' in def) = 0 then
      raise exception 'Expected an is_platform_admin() check in %', r.proname;
    end if;
    execute replace(def, 'public.is_platform_admin()', m ->> r.proname);
  end loop;
end;
$$;
