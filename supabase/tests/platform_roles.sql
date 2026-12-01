-- ============================================================================
-- Platform roles (migration 0224): who can open what.   TESTING ONLY.
--
-- Run:  npx -y supabase@latest db query --remote=<testing-ref> --yes -f supabase/tests/platform_roles.sql
-- One DO block ending in raise exception 'RESULTS: ...', so everything rolls back.
--
--   A   full platform admin (owner/admin/null)
--   F   ordinary firm member
--   SA  firm user made platform 'sales'      -> growth, tasks, organizations (view)
--   SU  firm user made platform 'support'    -> tickets, orgs, errors, health
--   FI  firm user made platform 'finance'    -> billing, revenue, subscriptions
--   DV  firm user made platform 'developer'  -> errors, health, platform audit
-- ============================================================================
do $$
declare
  a uuid; f uuid; sa uuid; su uuid; fi uuid; dv uuid;
  users uuid[];
  n int; n_all_orgs int; n_all_tickets int; n_all_leads int;
  log text := '';
  pass int := 0; fail int := 0;
begin
  select id into a from public.profiles
   where is_platform_admin and coalesce(platform_role, 'admin') in ('owner', 'admin') limit 1;
  select array_agg(user_id) into users from (
    select distinct m.user_id from public.memberships m join public.profiles p on p.id = m.user_id
     where m.status = 'active' and not p.is_platform_admin limit 2) x;
  if a is null or coalesce(array_length(users, 1), 0) < 2 then raise exception 'RESULTS: setup failed (need an admin + 2 firm users)'; end if;
  -- One test account plays every limited role in turn (see as_role below).
  f := users[1]; sa := users[2]; su := users[2]; fi := users[2]; dv := users[2];

  -- Real platform staff have no firm memberships: drop them (rolled back) so
  -- firm access can't mask the results.
  delete from public.memberships where user_id = sa;
  update public.profiles set is_platform_admin = true, platform_role = 'sales' where id = sa;
  select count(*) into n_all_orgs from public.organizations;
  select count(*) into n_all_tickets from public.support_tickets;
  select count(*) into n_all_leads from growth.leads;

  perform set_config('role', 'authenticated', true);

  -- F: a firm user can no longer make themselves platform staff
  perform set_config('request.jwt.claims', json_build_object('sub', f, 'role', 'authenticated')::text, true);
  begin
    update public.profiles set is_platform_admin = true, platform_role = 'owner' where id = f;
    fail := fail + 1; log := log || 'FAIL firm user self-promoted; ';
  exception when insufficient_privilege then pass := pass + 1; end;
  begin
    perform public.set_platform_access(f, 'owner', true);
    fail := fail + 1; log := log || 'FAIL firm user set_platform_access; ';
  exception when insufficient_privilege then pass := pass + 1; end;
  update public.profiles set full_name = full_name where id = f;
  get diagnostics n = row_count;
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL firm user cannot edit own profile; '; end if;

  -- SA: sales
  perform set_config('request.jwt.claims', json_build_object('sub', sa, 'role', 'authenticated')::text, true);
  if not public.is_platform_admin() then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales is full admin; '; end if;
  if growth.has_access() then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales lost growth; '; end if;
  if growth.can_use_tasks() then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales lost tasks; '; end if;
  if not growth.can_admin() then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales is growth admin; '; end if;
  select count(*) into n from growth.leads;
  if n = n_all_leads then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales cannot see all leads; '; end if;
  select count(*) into n from public.organizations;
  if n = n_all_orgs then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales cannot view organizations; '; end if;
  update public.organizations set name = name;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales edited an organization; '; end if;
  begin
    perform public.set_org_feature((select id from public.organizations limit 1), 'ai_summarization', false, null);
    fail := fail + 1; log := log || 'FAIL sales changed a firm feature; ';
  exception when others then pass := pass + 1; end;
  update public.subscriptions set seats = seats;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales edited a subscription; '; end if;
  update public.memberships set status = status;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales edited a membership; '; end if;
  select count(*) into n from public.support_tickets;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales sees tickets; '; end if;
  select count(*) into n from public.client_error_logs;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales sees error logs; '; end if;
  -- (everyone may see audit rows of their own actions)
  select count(*) into n from public.audit_logs where actor_id is distinct from sa;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales sees audit; '; end if;
  select count(*) into n from public.matters;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales sees firm matters; '; end if;
  select count(*) into n from public.profiles where is_platform_admin;
  if n >= 2 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales cannot see colleagues; '; end if;
  begin
    update public.profiles set platform_role = 'owner' where id = sa;
    fail := fail + 1; log := log || 'FAIL sales self-promoted; ';
  exception when insufficient_privilege then pass := pass + 1; end;
  begin
    perform public.set_platform_access(sa, 'owner', true);
    fail := fail + 1; log := log || 'FAIL sales set_platform_access; ';
  exception when insufficient_privilege then pass := pass + 1; end;
  begin
    perform public.set_platform_access(a, 'support', false);
    fail := fail + 1; log := log || 'FAIL sales revoked the admin; ';
  exception when insufficient_privilege then pass := pass + 1; end;
  update public.platform_settings set global_notice = global_notice;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales edited platform settings; '; end if;
  update public.plans set name = name;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL sales edited plans; '; end if;
  begin
    perform public.platform_resource_usage();  -- organizations area shows usage
    pass := pass + 1;
  exception when others then fail := fail + 1; log := log || 'FAIL sales resource usage: ' || sqlerrm || '; '; end;
  insert into growth.tasks (title, assignee_id, created_by) values ('ZZ role test', a, sa);
  pass := pass + 1;

  -- SU: support
  perform set_config('request.jwt.claims', '', true); perform set_config('role', 'postgres', true);
  update public.profiles set platform_role = 'support' where id = su;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', su, 'role', 'authenticated')::text, true);
  if not growth.has_access() then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL support has growth; '; end if;
  select count(*) into n from growth.leads;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL support sees leads; '; end if;
  select count(*) into n from growth.tasks where title = 'ZZ role test';
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL support cannot see tasks; '; end if;
  select count(*) into n from public.organizations;
  if n = n_all_orgs then pass := pass + 1; else fail := fail + 1; log := log || format('FAIL support sees %s/%s orgs; ', n, n_all_orgs); end if;
  select count(*) into n from public.support_tickets;
  if n = n_all_tickets then pass := pass + 1; else fail := fail + 1; log := log || format('FAIL support sees %s/%s tickets; ', n, n_all_tickets); end if;
  select count(*) into n from public.matters;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL support sees firm matters; '; end if;
  select count(*) into n from public.invoices;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL support sees firm invoices; '; end if;
  begin
    perform public.platform_resource_usage();
    pass := pass + 1;
  exception when others then fail := fail + 1; log := log || 'FAIL support resource usage: ' || sqlerrm || '; '; end;
  begin
    perform public.set_platform_access(su, 'owner', true);
    fail := fail + 1; log := log || 'FAIL support set_platform_access; ';
  exception when insufficient_privilege then pass := pass + 1; end;

  -- FI: finance
  perform set_config('request.jwt.claims', '', true); perform set_config('role', 'postgres', true);
  update public.profiles set platform_role = 'finance' where id = fi;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', fi, 'role', 'authenticated')::text, true);
  select count(*) into n from public.subscriptions;
  if n > 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL finance sees no subscriptions; '; end if;
  select count(*) into n from public.organizations;
  if n = n_all_orgs then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL finance cannot see orgs; '; end if;
  select count(*) into n from growth.leads;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL finance sees leads; '; end if;
  select count(*) into n from public.support_tickets;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL finance sees tickets; '; end if;
  select count(*) into n from public.memberships;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL finance sees memberships; '; end if;

  -- DV: developer
  perform set_config('request.jwt.claims', '', true); perform set_config('role', 'postgres', true);
  update public.profiles set platform_role = 'developer' where id = dv;
  perform set_config('role', 'authenticated', true);
  perform set_config('request.jwt.claims', json_build_object('sub', dv, 'role', 'authenticated')::text, true);
  select count(*) into n from public.organizations;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL developer sees orgs; '; end if;
  select count(*) into n from public.audit_logs where not is_platform_action and actor_id is distinct from dv;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL developer sees firm audit; '; end if;
  select count(*) into n from growth.leads;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL developer sees leads; '; end if;

  -- A: full admin keeps everything and can change roles
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  if public.is_platform_admin() and growth.has_access() and growth.can_admin() then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL admin lost access; '; end if;
  select count(*) into n from public.organizations;
  if n = n_all_orgs then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL admin orgs; '; end if;
  begin
    perform public.set_platform_access(sa, 'support', true);
    pass := pass + 1;
  exception when others then fail := fail + 1; log := log || 'FAIL admin cannot change role: ' || sqlerrm || '; '; end;

  raise exception 'RESULTS: % passed, % failed. %', pass, fail, log;
end;
$$;
