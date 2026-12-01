-- 0225: Sales may view Organizations (read-only) so they know which firms are
-- already customers, what plan they are on, and who their users are.
-- Writes on organizations stay owner/admin only (0224). Keep
-- src/features/platform/lib/platform-access.ts in step.
create or replace function public.platform_role_areas(p_role text)
returns text[]
language sql
immutable
as $$
  select case p_role
    when 'sales'     then array['growth', 'tasks', 'organizations']
    when 'support'   then array['tasks', 'support', 'organizations', 'errors', 'health']
    when 'developer' then array['tasks', 'errors', 'health', 'audit']
    when 'finance'   then array['tasks', 'billing', 'revenue', 'subscriptions']
    else array[]::text[]
  end;
$$;
