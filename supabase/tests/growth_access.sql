-- ============================================================================
-- Growth (internal sales CRM) — access + workflow checks.   TESTING ONLY.
--
-- Run:  npx -y supabase@latest db query --remote=<testing-ref> --yes -f supabase/tests/growth_access.sql
--
-- Everything happens inside one DO block that ends with
--   raise exception 'RESULTS: ...'
-- so every row it creates is rolled back. Expect the "error" output to start
-- with RESULTS and contain no "FAIL".
--
-- Identities (switched with request.jwt.claims while role = authenticated):
--   A  a platform admin with role owner/admin/null  → full access
--   S  a firm user temporarily made a platform 'support' admin → use, no admin
--   F  an ordinary firm member                      → no access at all
--   anon                                            → no access at all
-- ============================================================================
do $$
declare
  a uuid; s uuid; f uuid;
  v_lead uuid; v_lead2 uuid; v_firm uuid; v_contact uuid; v_fu uuid; v_task uuid;
  n int; ok boolean; j jsonb; t text;
  log text := '';
  pass int := 0; fail int := 0;

begin
  -- ── pick identities (as postgres) ───────────────────────────────────────
  select id into a from public.profiles
   where is_platform_admin and coalesce(platform_role, 'admin') in ('owner', 'admin') limit 1;
  select m.user_id into f from public.memberships m join public.profiles p on p.id = m.user_id
   where m.status = 'active' and not p.is_platform_admin limit 1;
  select m.user_id into s from public.memberships m join public.profiles p on p.id = m.user_id
   where m.status = 'active' and not p.is_platform_admin and m.user_id <> f limit 1;
  if a is null or f is null or s is null then raise exception 'RESULTS: setup failed (need an admin + 2 firm users)'; end if;
  update public.profiles set is_platform_admin = true, platform_role = 'support' where id = s;

  perform set_config('role', 'authenticated', true);

  -- ── F: ordinary firm member ─────────────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', f, 'role', 'authenticated')::text, true);
  select count(*) into n from growth.settings;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL F reads settings; '; end if;
  begin
    insert into growth.firms (name) values ('Firm-user firm');
    fail := fail + 1; log := log || 'FAIL F inserted a firm; ';
  exception when others then pass := pass + 1; end;
  begin
    perform growth.create_lead('{"name":"X"}'::jsonb, null, '{}'::jsonb);
    fail := fail + 1; log := log || 'FAIL F create_lead; ';
  exception when others then pass := pass + 1; end;
  begin
    perform growth.overview(now() - interval '30 days', now());
    fail := fail + 1; log := log || 'FAIL F overview; ';
  exception when others then pass := pass + 1; end;
  select count(*) into n from growth.unlinked_signups(10);
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL F sees signups; '; end if;
  begin
    perform growth.import_leads('[{"firm_name":"Y"}]'::jsonb, 'x.csv');
    fail := fail + 1; log := log || 'FAIL F import; ';
  exception when others then pass := pass + 1; end;

  select count(*) into n from growth.knowledge_documents;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL F reads knowledge; '; end if;
  select count(*) into n from growth.search_knowledge('price', 5);
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL F searches knowledge; '; end if;

  select (select count(*) from growth.webchat_sessions) + (select count(*) from growth.webchat_messages) + (select count(*) from growth.demo_bookings) + (select count(*) from growth.campaigns) + (select count(*) from growth.campaign_members) + (select count(*) from growth.email_events) + (select count(*) from growth.call_list(10)) + (select count(*) from growth.leads_without_phone(10)) + (select count(*) from growth.sequences) + (select count(*) from growth.sequence_enrollments) + (select count(*) from growth.tasks) into n;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL F reads chats/demos; '; end if;

  -- ── A: platform admin, full workflow ────────────────────────────────────
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);

  v_lead := growth.create_lead(
    '{"name":"Zz Test Chambers & Co.","website":"https://www.zztest-chambers.example/about","country":"ng","size_band":"6-15"}'::jsonb,
    '{"full_name":"Ada Test","job_title":"Managing Partner","is_decision_maker":true,"email":"ADA@zztest-chambers.example","email_verified":true}'::jsonb,
    '{"source":"referral","interest_level":"replied","pain_points":["Spreadsheets for billing","Missed hearing dates"]}'::jsonb);
  select firm_id, primary_contact_id into v_firm, v_contact from growth.leads where id = v_lead;

  -- firm normalisation
  select domain into t from growth.firms where id = v_firm;
  if t = 'zztest-chambers.example' then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL domain=' || coalesce(t, 'null') || '; '; end if;
  select email into t from growth.contacts where id = v_contact;
  if t = 'ada@zztest-chambers.example' then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL email lowercase; '; end if;

  -- score: fit 20 + size 15 + pain 20 + dm 15 + verified 10 + replied 10 = 90
  select score into n from growth.leads where id = v_lead;
  if n = 90 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL score=' || n || '; '; end if;
  select jsonb_array_length(score_breakdown) into n from growth.leads where id = v_lead;
  if n = 6 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL breakdown len; '; end if;

  -- contact change re-scores (unverify → verified 10 becomes 3)
  update growth.contacts set email_verified = false where id = v_contact;
  select score into n from growth.leads where id = v_lead;
  if n = 83 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL rescore after contact change=' || n || '; '; end if;

  -- history
  select count(*) into n from growth.activities where lead_id = v_lead and type = 'created';
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL created activity; '; end if;
  update growth.leads set stage = 'qualified' where id = v_lead;
  select count(*) into n from growth.activities where lead_id = v_lead and type = 'stage_change' and meta->>'to' = 'qualified';
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL stage history; '; end if;

  begin
    update growth.leads set stage = 'lost' where id = v_lead;
    fail := fail + 1; log := log || 'FAIL lost without reason allowed; ';
  exception when check_violation then pass := pass + 1; end;

  -- one open lead per firm
  begin
    perform growth.create_lead(jsonb_build_object('id', v_firm), null, '{}'::jsonb);
    fail := fail + 1; log := log || 'FAIL duplicate open lead; ';
  exception when unique_violation then pass := pass + 1; end;

  -- system activity types cannot be forged; activities cannot be edited
  begin
    insert into growth.activities (lead_id, type, meta) values (v_lead, 'stage_change', '{"to":"customer"}');
    fail := fail + 1; log := log || 'FAIL forged stage_change; ';
  exception when others then pass := pass + 1; end;
  insert into growth.activities (lead_id, type, body, direction) values (v_lead, 'call', 'Spoke to Ada', 'outbound');
  select count(*) into n from growth.leads where id = v_lead and last_interaction_at is not null;
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL last_interaction; '; end if;
  update growth.activities set body = 'edited' where lead_id = v_lead;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL activity edited; '; end if;

  -- follow-ups drive next_followup_at
  insert into growth.followups (lead_id, contact_id, title, due_at) values (v_lead, v_contact, 'Send proposal', now() + interval '2 days')
  returning id into v_fu;
  select count(*) into n from growth.leads where id = v_lead and next_followup_at is not null;
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL next_followup set; '; end if;
  update growth.followups set status = 'done', outcome = 'Sent' where id = v_fu;
  select count(*) into n from growth.leads where id = v_lead and next_followup_at is null;
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL next_followup cleared; '; end if;
  select count(*) into n from growth.activities where lead_id = v_lead and type = 'followup_done';
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL followup_done activity; '; end if;

  -- import: new row, a duplicate by domain (merge), a duplicate by email, a bad row
  j := growth.import_leads(
    '[{"firm_name":"Zz Import Partners","website":"zzimport.example","country":"GH","contact_name":"Kofi","email":"kofi@zzimport.example"},
      {"firm_name":"ZZ TEST CHAMBERS","email":"someone@zztest-chambers.example","contact_name":"Someone"},
      {"firm_name":"Whatever Name","email":"ada@zztest-chambers.example"},
      {"firm_name":"  "}]'::jsonb, 'test.csv');
  if (j->>'created')::int = 1 and (j->>'merged')::int = 2 and (j->>'skipped')::int = 1 then pass := pass + 1;
  else fail := fail + 1; log := log || 'FAIL import counts ' || (j - 'report')::text || '; '; end if;
  select count(*) into n from growth.firms where normalized_name = growth.normalize_firm_name('Zz Test Chambers');
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL dedupe firms=' || n || '; '; end if;

  -- do-not-contact
  insert into growth.followups (lead_id, contact_id, title, due_at) values (v_lead, v_contact, 'Chase', now() + interval '1 day');
  if growth.is_contactable(v_contact, 'email') then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL contactable before DNC; '; end if;
  perform growth.set_do_not_contact(v_contact, 'Asked us to stop');
  if not growth.is_contactable(v_contact, 'email') then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL still contactable; '; end if;
  select count(*) into n from growth.followups where lead_id = v_lead and status = 'pending';
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL pending followups after DNC; '; end if;

  -- overview
  j := growth.overview(now() - interval '30 days', now() + interval '1 minute');
  if (j->>'total_prospects')::int >= 2 and j ? 'trend' and j ? 'by_source' then pass := pass + 1;
  else fail := fail + 1; log := log || 'FAIL overview; '; end if;

  -- do-not-contact for someone with no email or phone (LinkedIn-only)
  insert into growth.contacts (full_name, firm_id) values ('No Details Person', v_firm) returning id into v_lead2;
  perform growth.set_do_not_contact(v_lead2, 'Declined on LinkedIn');
  select count(*) into n from growth.contacts where id = v_lead2 and do_not_contact_at is not null;
  if n = 1 and not growth.is_contactable(v_lead2) then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL DNC flag without email; '; end if;
  -- lifting (admin) really makes them contactable again
  perform growth.clear_do_not_contact(v_lead2);
  if growth.is_contactable(v_lead2) then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL lift DNC; '; end if;
  -- the suppressed contact is deleted, then re-imported later: flagged on arrival
  delete from growth.contacts where id = v_contact;
  insert into growth.contacts (full_name, email) values ('Re-import', 'ADA@zztest-chambers.example') returning id into v_lead2;
  select count(*) into n from growth.contacts where id = v_lead2 and do_not_contact_at is not null;
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL suppressed re-import not flagged; '; end if;

  -- knowledge base: drafts are not searchable, publishing is; edits keep history
  insert into growth.knowledge_documents (title, category, body, status) values
    ('ZZ test doc', 'faq', 'Zebracorn widgets are supported on every plan.', 'draft') returning id into v_lead2;
  select count(*) into n from growth.search_knowledge('zebracorn', 5);
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL draft searchable; '; end if;
  update growth.knowledge_documents set status = 'published' where id = v_lead2;
  select count(*) into n from growth.search_knowledge('zebracorn widgets', 5);
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL published not searchable; '; end if;
  update growth.knowledge_documents set body = 'Zebracorn widgets are supported on Business only.' where id = v_lead2;
  select count(*) into n from growth.knowledge_versions where document_id = v_lead2 and version = 1 and body like '%every plan%';
  if n = 1 and (select version from growth.knowledge_documents where id = v_lead2) = 2 then pass := pass + 1;
  else fail := fail + 1; log := log || 'FAIL knowledge version history; '; end if;
  -- the assistant log cannot be written or forged by staff
  begin
    insert into growth.agent_runs (task, provider, status) values ('answer', 'groq', 'ok');
    fail := fail + 1; log := log || 'FAIL staff wrote agent_runs; ';
  exception when others then pass := pass + 1; end;
  -- auto-send claim function is not callable by staff
  begin
    perform growth.claim_due_emails(5);
    fail := fail + 1; log := log || 'FAIL staff called claim_due_emails; ';
  exception when insufficient_privilege then pass := pass + 1; end;

  -- website chat: the public-only functions are not callable by signed-in staff
  begin
    perform growth.capture_web_lead(null, '{"name":"x","email":"x@y.zz","consent":true}');
    fail := fail + 1; log := log || 'FAIL staff called capture_web_lead; ';
  exception when insufficient_privilege then pass := pass + 1; end;
  begin
    perform growth.search_knowledge_public('price', 3);
    fail := fail + 1; log := log || 'FAIL staff called search_knowledge_public; ';
  exception when insufficient_privilege then pass := pass + 1; end;
  -- staff cannot write chat messages (only the Edge Function can)
  begin
    insert into growth.webchat_sessions (token_hash) values ('zz-test');
    fail := fail + 1; log := log || 'FAIL staff created a chat; ';
  exception when others then pass := pass + 1; end;

  -- calls: call list, outcomes set the next step, do-not-call blocks the number
  v_lead2 := growth.create_lead('{"name":"ZZ Call Test Chambers","country":"NG","public_phone":"+2348000000001"}', '{"full_name":"Bisi Caller"}', '{"stage":"contacted"}');
  select count(*) into n from growth.call_list(500) where lead_id = v_lead2;
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL lead with phone not on call list; '; end if;
  perform growth.log_call(v_lead2, 'no_answer', null, null);
  select count(*) into n from growth.followups where lead_id = v_lead2 and status = 'pending' and channel = 'phone';
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL no_answer retry; '; end if;
  begin
    perform growth.log_call(v_lead2, 'callback', null, null);
    fail := fail + 1; log := log || 'FAIL callback without time; ';
  exception when others then pass := pass + 1; end;
  perform growth.log_call(v_lead2, 'wants_demo', 'Friday', null);
  select count(*) into n from growth.demo_bookings where lead_id = v_lead2;
  if n = 1 and (select stage from growth.leads where id = v_lead2) = 'engaged'
     and not exists (select 1 from growth.followups where lead_id = v_lead2 and channel = 'phone' and status = 'pending') then pass := pass + 1;
  else fail := fail + 1; log := log || 'FAIL wants_demo; '; end if;
  perform growth.log_call(v_lead2, 'do_not_call', 'asked', null);
  select count(*) into n from growth.call_list(500) where lead_id = v_lead2;
  if n = 0 and exists (select 1 from growth.suppressions where kind = 'phone' and value = '+2348000000001') then pass := pass + 1;
  else fail := fail + 1; log := log || 'FAIL do_not_call; '; end if;

  -- sequences: enrol creates steps; a reply stops it; closing a lead stops it
  insert into growth.sequences (name, active) values ('ZZ seq test', true) returning id into v_fu;
  insert into growth.sequence_steps (sequence_id, position, day_offset, channel, title) values (v_fu, 1, 0, 'phone', 'Call'), (v_fu, 2, 3, 'email', 'Email');
  v_lead2 := growth.create_lead('{"name":"ZZ Seq Test Chambers","country":"NG","public_phone":"+2348000000002"}', '{"full_name":"Seq Person"}', '{"stage":"contacted"}');
  j := growth.enroll_in_sequence(v_fu, array[v_lead2]);
  select count(*) into n from growth.followups where lead_id = v_lead2 and enrollment_id is not null and status = 'pending';
  if (j->>'enrolled')::int = 1 and n = 2 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL enrol ' || j::text || ' steps=' || n || '; '; end if;
  j := growth.enroll_in_sequence(v_fu, array[v_lead2]);
  if (j->>'enrolled')::int = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL double enrol; '; end if;
  insert into growth.activities (lead_id, type, direction, body) values (v_lead2, 'email', 'inbound', 'They replied');
  select count(*) into n from growth.followups where lead_id = v_lead2 and enrollment_id is not null and status = 'pending';
  if n = 0 and exists (select 1 from growth.sequence_enrollments where lead_id = v_lead2 and status = 'stopped' and stop_reason = 'they replied') then pass := pass + 1;
  else fail := fail + 1; log := log || 'FAIL reply did not stop sequence; '; end if;
  j := growth.report(now() - interval '30 days', now() + interval '1 minute');
  if j ? 'channels' and j ? 'signups' then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL report; '; end if;
  perform growth.sync_signup_stages();
  pass := pass + 1;

  -- campaigns: approval gate, frozen once approved, privileged webhook functions
  insert into growth.campaigns (name, email_subject, email_body, filters)
  values ('ZZ gate test', 'Hi {firm}', 'Hello {first_name}', jsonb_build_object('lead_ids', jsonb_build_array(v_lead))) returning id into v_fu;
  begin
    perform growth.launch_campaign(v_fu);
    fail := fail + 1; log := log || 'FAIL launched unapproved campaign; ';
  exception when others then pass := pass + 1; end;
  perform growth.approve_campaign(v_fu);
  update growth.campaigns set email_body = 'changed after approval' where id = v_fu;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL edited approved campaign; '; end if;
  perform growth.unapprove_campaign(v_fu);
  begin
    perform growth.record_email_event('x', 'email.bounced', 'y', 'z@z.zz', '{}');
    fail := fail + 1; log := log || 'FAIL staff called record_email_event; ';
  exception when insufficient_privilege then pass := pass + 1; end;
  begin
    perform growth.unsubscribe_email('z@z.zz', 'test');
    fail := fail + 1; log := log || 'FAIL staff called unsubscribe_email; ';
  exception when insufficient_privilege then pass := pass + 1; end;

  -- settings: weights must total 100
  begin
    update growth.settings set scoring = jsonb_set(scoring, '{weights,pain}', '50');
    fail := fail + 1; log := log || 'FAIL weights not 100 accepted; ';
  exception when check_violation then pass := pass + 1; end;

  -- team tasks: only platform users can be given tasks; done is stamped
  begin
    insert into growth.tasks (title, assignee_id, created_by) values ('ZZ task for a firm user', f, a);
    fail := fail + 1; log := log || 'FAIL task given to a firm user; ';
  exception when others then pass := pass + 1; end;
  insert into growth.tasks (title, assignee_id, created_by, lead_id) values ('ZZ call this firm', s, a, v_lead) returning id into v_task;
  update growth.tasks set status = 'done' where id = v_task;
  select count(*) into n from growth.tasks where id = v_task and completed_at is not null and completed_by = a;
  if n = 1 and exists (select 1 from growth.activities where lead_id = v_lead and meta->>'task_id' = v_task::text) then pass := pass + 1;
  else fail := fail + 1; log := log || 'FAIL task done stamp / lead note; '; end if;

  -- ── S: support role — can work leads, cannot delete or change settings ──
  perform set_config('request.jwt.claims', json_build_object('sub', s, 'role', 'authenticated')::text, true);
  select count(*) into n from growth.leads where id = v_lead;
  if n = 1 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL S cannot read; '; end if;
  delete from growth.leads where id = v_lead;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL S deleted a lead; '; end if;
  update growth.settings set scoring = scoring;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL S changed settings; '; end if;
  begin
    perform growth.clear_do_not_contact(v_contact);
    fail := fail + 1; log := log || 'FAIL S lifted DNC; ';
  exception when others then pass := pass + 1; end;
  delete from growth.tasks where id = v_task;
  get diagnostics n = row_count;
  if n = 0 then pass := pass + 1; else fail := fail + 1; log := log || 'FAIL non-creator deleted a task; '; end if;
  begin
    perform growth.approve_campaign(v_fu);
    fail := fail + 1; log := log || 'FAIL support approved a campaign; ';
  exception when insufficient_privilege then pass := pass + 1; end;

  -- ── anon ────────────────────────────────────────────────────────────────
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
  begin
    select count(*) into n from growth.leads;
    fail := fail + 1; log := log || 'FAIL anon read leads; ';
  exception when insufficient_privilege then pass := pass + 1; end;
  begin
    perform growth.overview(now() - interval '1 day', now());
    fail := fail + 1; log := log || 'FAIL anon overview; ';
  exception when insufficient_privilege then pass := pass + 1; end;

  raise exception 'RESULTS: % passed, % failed. %', pass, fail, log;
end;
$$;
