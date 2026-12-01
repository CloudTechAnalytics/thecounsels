-- ============================================================================
-- Migration 0218 — Counsel Growth AI, Phase 3: website chat + demo requests.
--
--  * growth.webchat_sessions / webchat_messages — chats from the public site.
--    Visitors never touch these tables directly: the growth-webchat Edge
--    Function (service role) reads/writes them. Staff can read them.
--  * growth.demo_bookings — demo requests (from the chat or added by staff).
--  * growth.settings.webchat — on/off (ships OFF), greeting, AI use,
--    notification address, allowed website origins.
--  * Service-only functions: public knowledge search (customer-facing
--    categories only, published only), rate limiting, lead capture.
--  * Privacy: chats that never produced a lead are deleted after 90 days.
-- ============================================================================

create table growth.webchat_sessions (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  ip_hash text,
  user_agent text,
  first_page text,
  last_page text,
  referrer text,
  status text not null default 'open' check (status in ('open', 'lead_captured', 'handoff', 'closed')),
  lead_id uuid references growth.leads(id) on delete set null,
  message_count int not null default 0,
  created_at timestamptz not null default now(),
  last_message_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by uuid references public.profiles(id) on delete set null
);
create index webchat_sessions_recent_idx on growth.webchat_sessions (last_message_at desc);
create index webchat_sessions_ip_idx on growth.webchat_sessions (ip_hash, created_at desc);
create index webchat_sessions_lead_idx on growth.webchat_sessions (lead_id) where lead_id is not null;

create table growth.webchat_messages (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references growth.webchat_sessions(id) on delete cascade,
  role text not null check (role in ('visitor', 'bot', 'system')),
  body text not null check (length(body) between 1 and 4000),
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index webchat_messages_session_idx on growth.webchat_messages (session_id, created_at);

create table growth.demo_bookings (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references growth.leads(id) on delete cascade,
  source text not null default 'manual' check (source in ('website_chat', 'manual', 'email', 'whatsapp', 'other')),
  preferred_time text,
  scheduled_at timestamptz,
  status text not null default 'requested' check (status in ('requested', 'scheduled', 'completed', 'no_show', 'cancelled')),
  presenter_id uuid references public.profiles(id) on delete set null,
  notes text,
  outcome text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index demo_bookings_lead_idx on growth.demo_bookings (lead_id);
create index demo_bookings_status_idx on growth.demo_bookings (status, scheduled_at);
create trigger demo_bookings_touch before update on growth.demo_bookings
  for each row execute function growth.touch_updated_at();

alter table growth.settings
  add column if not exists webchat jsonb not null default jsonb_build_object(
    'enabled', false,
    'greeting', 'Hi! I''m The Counsel''s assistant. Ask me about features, pricing or the free trial, or leave your details and our team will get back to you.',
    'use_ai', false,
    'notify_email', 'cloudtechanalytics.consultant@gmail.com',
    'owner_id', null,
    'allowed_origins', jsonb_build_array(
      'https://thecounsels.org', 'https://www.thecounsels.org',
      'https://thecounsels-testing.vercel.app', 'http://localhost:5173', 'http://localhost:5199'));

-- ── RLS: staff read; the Edge Function writes with the service role ─────────
alter table growth.webchat_sessions enable row level security;
alter table growth.webchat_messages enable row level security;
alter table growth.demo_bookings enable row level security;

create policy webchat_sessions_select on growth.webchat_sessions for select to authenticated using (growth.has_access());
create policy webchat_sessions_update on growth.webchat_sessions for update to authenticated using (growth.has_access()) with check (growth.has_access());
create policy webchat_messages_select on growth.webchat_messages for select to authenticated using (growth.has_access());

create policy demo_bookings_select on growth.demo_bookings for select to authenticated using (growth.has_access());
create policy demo_bookings_insert on growth.demo_bookings for insert to authenticated with check (growth.has_access());
create policy demo_bookings_update on growth.demo_bookings for update to authenticated using (growth.has_access()) with check (growth.has_access());
create policy demo_bookings_delete on growth.demo_bookings for delete to authenticated using (growth.can_admin());

grant select, update on growth.webchat_sessions to authenticated;
grant select on growth.webchat_messages to authenticated;
grant select, insert, update, delete on growth.demo_bookings to authenticated;
revoke insert, delete on growth.webchat_sessions from authenticated;
revoke insert, update, delete on growth.webchat_messages from authenticated;
grant all on growth.webchat_sessions, growth.webchat_messages, growth.demo_bookings to service_role;
revoke all on growth.webchat_sessions, growth.webchat_messages, growth.demo_bookings from anon;

-- ── Public knowledge search (service role only) ─────────────────────────────
-- Customer-facing categories only: never objection notes, templates, scripts.
create or replace function growth.search_knowledge_public(p_query text, p_limit int default 5)
returns table (id uuid, title text, category text, template_key text, body text, snippet text, rank real)
language sql
stable
security definer
set search_path = growth, public
as $$
  with q as (
    select case when length(trim(coalesce(p_query, ''))) = 0 then null
                else websearch_to_tsquery('english', p_query) end as tsq,
           case when length(trim(coalesce(p_query, ''))) = 0 then null
                else nullif(array_to_string(array(
                       select lexeme from unnest(to_tsvector('english', p_query))), ' | '), '')::tsquery end as anyq
  )
  select d.id, d.title, d.category, d.template_key, d.body, ''::text as snippet,
         greatest(ts_rank(d.search, q.tsq) * 2, ts_rank(d.search, q.anyq))::real as rank
    from growth.knowledge_documents d, q
   where d.status = 'published'
     and d.category in ('product_overview', 'features', 'plans_pricing', 'faq', 'onboarding', 'support', 'demo')
     and q.anyq is not null
     and (d.search @@ q.tsq or d.search @@ q.anyq)
   order by rank desc, d.updated_at desc
   limit least(greatest(p_limit, 1), 10);
$$;

-- ── Rate limit (service role only). Returns null when allowed. ──────────────
create or replace function growth.webchat_rate_check(p_ip_hash text, p_session uuid)
returns text
language plpgsql
stable
security definer
set search_path = growth, public
as $$
declare
  n int;
begin
  if p_session is not null then
    select message_count into n from growth.webchat_sessions where id = p_session;
    if coalesce(n, 0) >= 40 then return 'This chat has reached its limit. Please leave your details and we will get back to you.'; end if;
  end if;
  if p_ip_hash is not null then
    select count(*) into n from growth.webchat_messages m join growth.webchat_sessions s on s.id = m.session_id
     where s.ip_hash = p_ip_hash and m.role = 'visitor' and m.created_at > now() - interval '1 hour';
    if n >= 120 then return 'Too many messages. Please try again later.'; end if;
    select count(*) into n from growth.webchat_sessions where ip_hash = p_ip_hash and created_at > now() - interval '1 hour';
    if p_session is null and n >= 10 then return 'Too many chats started. Please try again later.'; end if;
  end if;
  return null;
end;
$$;

-- ── Capture a visitor as a lead (service role only) ─────────────────────────
-- p: name*, email*, consent* (true), firm, phone, role, size_band, need,
--    wants_demo, preferred_time, wants_human, page
create or replace function growth.capture_web_lead(p_session uuid, p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  v_email text := nullif(lower(trim(p->>'email')), '');
  v_name text := nullif(trim(p->>'name'), '');
  v_firm_name text := nullif(trim(p->>'firm'), '');
  v_domain text;
  v_firm uuid;
  v_contact uuid;
  v_lead uuid;
  v_new_lead boolean := false;
  v_demo boolean := coalesce((p->>'wants_demo')::boolean, false);
  v_human boolean := coalesce((p->>'wants_human')::boolean, false);
  v_interest text;
  v_size text := case when p->>'size_band' in ('solo', '2-5', '6-15', '16-50', '51-200', '200+') then p->>'size_band' end;
  v_owner uuid;
  v_transcript text;
  v_dm boolean := coalesce(p->>'role', '') ~* '(managing|senior)? ?partner|principal|head of chambers|founder|owner|director|ceo|practice manager';
begin
  if not coalesce((p->>'consent')::boolean, false) then raise exception 'Consent is required'; end if;
  if v_email is null or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'A valid email is required'; end if;
  if v_name is null then raise exception 'Name is required'; end if;
  select nullif(webchat->>'owner_id', '')::uuid into v_owner from growth.settings where id;

  v_interest := case when v_demo then 'demo_or_trial' when v_human then 'meeting_requested' else 'replied' end;

  select id, firm_id into v_contact, v_firm from growth.contacts where email = v_email;
  v_domain := growth.domain_of(v_email);
  if growth.is_free_mail_domain(v_domain) then v_domain := null; end if;
  if v_firm is null and v_domain is not null then
    select id into v_firm from growth.firms where domain = v_domain;
  end if;
  if v_firm is null and v_firm_name is not null then
    select id into v_firm from growth.firms where normalized_name = growth.normalize_firm_name(v_firm_name) order by created_at limit 1;
  end if;
  if v_firm is null then
    insert into growth.firms (name, domain, size_band, research_source, researched_at, research_confidence)
    values (coalesce(left(v_firm_name, 200), v_name || ' (firm not given)'), v_domain, v_size, 'Website chat (self-reported)', current_date, 'low')
    returning id into v_firm;
  else
    update growth.firms set size_band = coalesce(size_band, v_size) where id = v_firm;
  end if;

  if v_contact is null then
    insert into growth.contacts (firm_id, full_name, job_title, is_decision_maker, email, email_verified, phone, source)
    values (v_firm, left(v_name, 200), nullif(left(trim(p->>'role'), 120), ''), v_dm, v_email, false,
            nullif(trim(p->>'phone'), ''), 'Website chat')
    returning id into v_contact;
  else
    update growth.contacts set
      firm_id = coalesce(firm_id, v_firm),
      job_title = coalesce(job_title, nullif(left(trim(p->>'role'), 120), '')),
      phone = coalesce(phone, nullif(trim(p->>'phone'), '')),
      is_decision_maker = is_decision_maker or v_dm
    where id = v_contact;
  end if;

  select id into v_lead from growth.leads where firm_id = v_firm and stage not in ('customer', 'lost', 'disqualified') limit 1;
  if v_lead is null then
    insert into growth.leads (firm_id, primary_contact_id, stage, owner_id, source, source_detail, interest_level, pain_points)
    values (v_firm, v_contact, case when v_demo or v_human then 'engaged' else 'new' end, v_owner, 'website',
            'Website chat' || coalesce(' on ' || left(p->>'page', 120), ''), v_interest,
            case when nullif(trim(p->>'need'), '') is not null then array[left(trim(p->>'need'), 200)] else '{}' end)
    returning id into v_lead;
    v_new_lead := true;
  else
    update growth.leads set
      primary_contact_id = coalesce(primary_contact_id, v_contact),
      interest_level = case
        when array_position(array['none','aware','replied','meeting_requested','demo_or_trial'], v_interest)
           > array_position(array['none','aware','replied','meeting_requested','demo_or_trial'], interest_level)
        then v_interest else interest_level end,
      pain_points = case when nullif(trim(p->>'need'), '') is not null and not (left(trim(p->>'need'), 200) = any(pain_points))
                         then pain_points || left(trim(p->>'need'), 200) else pain_points end
    where id = v_lead;
  end if;

  insert into growth.contact_consents (contact_id, channel, basis, status, source, evidence, captured_by)
  values (v_contact, 'email', 'consent', 'granted', 'website_chat',
          'Ticked the consent box in the website chat' || coalesce(' on ' || left(p->>'page', 120), '') || ' at ' || now()::text, null);

  if v_demo then
    insert into growth.demo_bookings (lead_id, source, preferred_time, created_by)
    values (v_lead, 'website_chat', nullif(left(trim(p->>'preferred_time'), 200), ''), null);
  end if;

  insert into growth.followups (lead_id, contact_id, title, channel, due_at, priority, owner_id, notes)
  values (v_lead, v_contact,
          case when v_demo then 'Website chat: demo request, reply to agree a time'
               when v_human then 'Website chat: visitor asked to talk to a person'
               else 'Website chat: new enquiry, reply' end,
          'email', now() + interval '2 hours', 'high', v_owner,
          nullif(concat_ws(E'\n',
            case when nullif(trim(p->>'need'), '') is not null then 'Need: ' || left(trim(p->>'need'), 300) end,
            case when nullif(trim(p->>'preferred_time'), '') is not null then 'Preferred time: ' || left(trim(p->>'preferred_time'), 200) end,
            case when nullif(trim(p->>'phone'), '') is not null then 'Phone: ' || trim(p->>'phone') end), ''));

  select string_agg(case role when 'visitor' then 'Visitor: ' when 'bot' then 'Assistant: ' else '' end || left(body, 500), E'\n' order by created_at)
    into v_transcript
    from (select role, body, created_at from growth.webchat_messages where session_id = p_session order by created_at desc limit 20) m;

  insert into growth.activities (lead_id, firm_id, contact_id, type, direction, body, meta, actor_id)
  values (v_lead, v_firm, v_contact, 'other', 'inbound',
          'Website chat' || case when v_demo then ' (demo request)' when v_human then ' (asked for a person)' else '' end
            || coalesce(E'\n\n' || v_transcript, ''),
          jsonb_build_object('webchat_session', p_session, 'page', p->>'page'), null);

  update growth.webchat_sessions
     set lead_id = v_lead, status = case when v_human or v_demo then 'handoff' else 'lead_captured' end
   where id = p_session;

  return jsonb_build_object('lead_id', v_lead, 'new_lead', v_new_lead, 'firm_id', v_firm, 'contact_id', v_contact);
end;
$$;

revoke all on function growth.search_knowledge_public(text, int) from public, anon, authenticated;
revoke all on function growth.webchat_rate_check(text, uuid) from public, anon, authenticated;
revoke all on function growth.capture_web_lead(uuid, jsonb) from public, anon, authenticated;
grant execute on function growth.search_knowledge_public(text, int) to service_role;
grant execute on function growth.webchat_rate_check(text, uuid) to service_role;
grant execute on function growth.capture_web_lead(uuid, jsonb) to service_role;

-- ── Retention: anonymous chats (no lead) are deleted after 90 days ──────────
create or replace function growth.purge_old_webchats()
returns void
language sql
security definer
set search_path = growth, public
as $$
  delete from growth.webchat_sessions where lead_id is null and last_message_at < now() - interval '90 days';
$$;
revoke all on function growth.purge_old_webchats() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule('growth-purge-webchats') where exists (select 1 from cron.job where jobname = 'growth-purge-webchats');
  perform cron.schedule('growth-purge-webchats', '30 2 * * *', 'select growth.purge_old_webchats();');
end;
$$;

notify pgrst, 'reload schema';

-- Content tweak found in testing: label the trial paragraph so "is there a
-- free trial?" quotes it first (0217 seeds it this way on fresh installs).
update growth.knowledge_documents
   set body = replace(body, 'Any firm can try The Counsel free for 30 days. No card is needed to start.',
                            'Free trial: any firm can try The Counsel free for 30 days. No card is needed to start.')
 where title = 'Free trial and how to start' and body like '%Any firm can try The Counsel free for 30 days.%';
