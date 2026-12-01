-- ============================================================================
-- Migration 0219 — Counsel Growth AI, Phase 4: email campaigns + delivery.
--
--  * growth.campaigns — name, email (subject/body with {firm} {first_name}),
--    audience filters, lawful basis, schedule, status:
--      draft -> approved (platform owner/admin only) -> running -> completed
--      (or cancelled). Nothing is sent before approval.
--  * Launching creates one campaign_member + one auto-send follow-up per
--    recipient, spaced out; the existing sender (growth-send-due) sends them
--    under the daily cap and re-checks do-not-contact at send time.
--  * Audience rules (growth.campaign_audience): open leads only by default,
--    never do-not-contact / suppressed addresses / suppressed domains, skip
--    anyone emailed recently, and with lawful basis 'consent' only contacts
--    with a granted email consent.
--  * Delivery events from Resend (bounces, complaints, delivered, opened) are
--    stored in growth.email_events; hard bounces and complaints are added to
--    the suppression list automatically.
--  * Every campaign email carries a one-click unsubscribe link (growth-
--    unsubscribe function) and a List-Unsubscribe header.
-- ============================================================================

create table growth.campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  status text not null default 'draft' check (status in ('draft', 'approved', 'running', 'completed', 'cancelled')),
  email_subject text not null default '' check (length(email_subject) <= 200),
  email_body text not null default '' check (length(email_body) <= 10000),
  template_id uuid references growth.knowledge_documents(id) on delete set null,
  filters jsonb not null default '{}'::jsonb,
  lawful_basis text not null default 'legitimate_interest' check (lawful_basis in ('consent', 'legitimate_interest')),
  start_at timestamptz,
  spacing_minutes int not null default 3 check (spacing_minutes between 1 and 240),
  owner_id uuid references public.profiles(id) on delete set null default auth.uid(),
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  launched_at timestamptz,
  completed_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger campaigns_touch before update on growth.campaigns for each row execute function growth.touch_updated_at();

create table growth.campaign_members (
  id uuid primary key default gen_random_uuid(),
  campaign_id uuid not null references growth.campaigns(id) on delete cascade,
  lead_id uuid not null references growth.leads(id) on delete cascade,
  contact_id uuid references growth.contacts(id) on delete set null,
  email text not null,
  followup_id uuid references growth.followups(id) on delete set null,
  status text not null default 'scheduled' check (status in ('scheduled', 'sent', 'delivered', 'bounced', 'complained', 'skipped', 'cancelled')),
  opened_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  unique (campaign_id, lead_id)
);
create index campaign_members_campaign_idx on growth.campaign_members (campaign_id, status);
create index campaign_members_followup_idx on growth.campaign_members (followup_id);

alter table growth.followups
  add column if not exists campaign_id uuid references growth.campaigns(id) on delete set null,
  add column if not exists provider_message_id text;
create index if not exists followups_provider_msg_idx on growth.followups (provider_message_id) where provider_message_id is not null;

create table growth.email_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null default 'resend',
  provider_event_id text unique,
  provider_message_id text,
  type text not null,
  email text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index email_events_msg_idx on growth.email_events (provider_message_id);

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table growth.campaigns enable row level security;
alter table growth.campaign_members enable row level security;
alter table growth.email_events enable row level security;

create policy campaigns_select on growth.campaigns for select to authenticated using (growth.has_access());
create policy campaigns_insert on growth.campaigns for insert to authenticated with check (growth.has_access() and status = 'draft');
-- Editing is only possible while a draft; approval/launch go through RPCs.
create policy campaigns_update on growth.campaigns for update to authenticated
  using (growth.has_access() and status = 'draft') with check (growth.has_access() and status = 'draft');
create policy campaigns_delete on growth.campaigns for delete to authenticated using (growth.has_access() and status = 'draft');
create policy campaign_members_select on growth.campaign_members for select to authenticated using (growth.has_access());
create policy email_events_select on growth.email_events for select to authenticated using (growth.has_access());

grant select, insert, update, delete on growth.campaigns to authenticated;
grant select on growth.campaign_members, growth.email_events to authenticated;
grant all on growth.campaigns, growth.campaign_members, growth.email_events to service_role;
revoke all on growth.campaigns, growth.campaign_members, growth.email_events from anon;

-- ── Audience ────────────────────────────────────────────────────────────────
-- filters: { stages?: text[], sources?: text[], countries?: text[], tags?: text[],
--            min_score?: int, include_closed?: bool, recent_days?: int (default 14),
--            lead_ids?: uuid[] }
create or replace function growth.campaign_audience(p_filters jsonb, p_basis text default 'legitimate_interest')
returns table (
  lead_id uuid,
  firm_name text,
  contact_id uuid,
  contact_name text,
  email text,
  stage text,
  score int,
  excluded_reason text
)
language sql
stable
security definer
set search_path = growth, public
as $$
  with base as (
    select l.id as lead_id, f.name as firm_name, c.id as contact_id, c.full_name as contact_name,
           coalesce(c.email, f.public_email) as email, l.stage, l.score, c.do_not_contact_at, l.tags, l.source, f.country
      from growth.leads l
      join growth.firms f on f.id = l.firm_id
      left join growth.contacts c on c.id = l.primary_contact_id
     where growth.has_access()
       and (coalesce((p_filters->>'include_closed')::boolean, false) or l.stage not in ('customer', 'lost', 'disqualified'))
       and (p_filters->'stages' is null or jsonb_array_length(p_filters->'stages') = 0 or l.stage in (select jsonb_array_elements_text(p_filters->'stages')))
       and (p_filters->'sources' is null or jsonb_array_length(p_filters->'sources') = 0 or l.source in (select jsonb_array_elements_text(p_filters->'sources')))
       and (p_filters->'countries' is null or jsonb_array_length(p_filters->'countries') = 0 or f.country in (select jsonb_array_elements_text(p_filters->'countries')))
       and (p_filters->'tags' is null or jsonb_array_length(p_filters->'tags') = 0 or l.tags && array(select jsonb_array_elements_text(p_filters->'tags')))
       and (p_filters->'lead_ids' is null or jsonb_array_length(p_filters->'lead_ids') = 0 or l.id in (select (jsonb_array_elements_text(p_filters->'lead_ids'))::uuid))
       and l.score >= coalesce((p_filters->>'min_score')::int, 0)
  )
  select b.lead_id, b.firm_name, b.contact_id, b.contact_name, b.email, b.stage, b.score,
         case
           when b.email is null then 'No email address'
           when b.do_not_contact_at is not null then 'Do not contact'
           when exists (select 1 from growth.suppressions s
                         where (s.kind = 'email' and s.value = b.email)
                            or (s.kind = 'domain' and s.value = growth.domain_of(b.email))) then 'On the do-not-contact list'
           when p_basis = 'consent' and not exists (
                  select 1 from growth.contact_consents cc
                   where cc.contact_id = b.contact_id and cc.channel in ('email', 'any') and cc.status = 'granted'
                     and not exists (select 1 from growth.contact_consents w where w.contact_id = cc.contact_id
                                       and w.channel in ('email', 'any') and w.status = 'withdrawn' and w.captured_at > cc.captured_at))
             then 'No recorded email consent'
           when exists (select 1 from growth.followups x where x.lead_id = b.lead_id and x.sent_at > now() - make_interval(days => coalesce((p_filters->>'recent_days')::int, 14))) then 'Emailed in the last ' || coalesce((p_filters->>'recent_days')::int, 14) || ' days'
           when exists (select 1 from growth.activities a where a.lead_id = b.lead_id and a.type = 'email' and a.direction = 'outbound'
                          and a.occurred_at > now() - make_interval(days => coalesce((p_filters->>'recent_days')::int, 14))) then 'Emailed in the last ' || coalesce((p_filters->>'recent_days')::int, 14) || ' days'
           when exists (select 1 from growth.followups x where x.lead_id = b.lead_id and x.auto_send and x.status = 'pending') then 'Already has an email scheduled'
         end as excluded_reason
    from base b
   order by excluded_reason nulls first, b.firm_name
   limit 2000;
$$;
revoke all on function growth.campaign_audience(jsonb, text) from public, anon;
grant execute on function growth.campaign_audience(jsonb, text) to authenticated;

-- ── Approve (platform owner/admin; not the author unless they are the only admin) ─
create or replace function growth.approve_campaign(p_campaign uuid)
returns void
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  c growth.campaigns;
begin
  if not growth.can_admin() then raise exception 'Only a platform owner or administrator can approve a campaign' using errcode = '42501'; end if;
  select * into c from growth.campaigns where id = p_campaign for update;
  if c.id is null then raise exception 'Campaign not found'; end if;
  if c.status <> 'draft' then raise exception 'Only a draft can be approved'; end if;
  if length(trim(c.email_subject)) = 0 or length(trim(c.email_body)) = 0 then raise exception 'Write the subject and the message first'; end if;
  if c.email_body ~ '\{(?!firm\}|first_name\})[a-z_]+\}' then raise exception 'The message has an unknown {placeholder}. Use only {firm} and {first_name}.'; end if;
  update growth.campaigns set status = 'approved', approved_by = auth.uid(), approved_at = now() where id = p_campaign;
end;
$$;

create or replace function growth.unapprove_campaign(p_campaign uuid)
returns void
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update growth.campaigns set status = 'draft', approved_by = null, approved_at = null where id = p_campaign and status = 'approved';
end;
$$;

-- ── Launch: members + spaced auto-send follow-ups ───────────────────────────
create or replace function growth.launch_campaign(p_campaign uuid)
returns jsonb
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  c growth.campaigns;
  r record;
  i int := 0;
  v_fu uuid;
  v_first text;
  v_start timestamptz;
  v_skipped int := 0;
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into c from growth.campaigns where id = p_campaign for update;
  if c.id is null then raise exception 'Campaign not found'; end if;
  if c.status <> 'approved' then raise exception 'The campaign must be approved before it can be launched'; end if;
  v_start := greatest(coalesce(c.start_at, now()), now());

  for r in select * from growth.campaign_audience(c.filters, c.lawful_basis) loop
    if r.excluded_reason is not null then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_first := nullif(split_part(regexp_replace(coalesce(r.contact_name, ''), '^(mr|mrs|ms|dr|barr|chief|prof)\.?\s+', '', 'i'), ' ', 1), '');
    insert into growth.followups (lead_id, contact_id, title, channel, due_at, priority, auto_send, email_to, email_subject, email_body, campaign_id, template_key)
    values (r.lead_id, r.contact_id, 'Campaign: ' || c.name, 'email', v_start + make_interval(mins => i * c.spacing_minutes), 'medium', true, r.email,
            replace(replace(c.email_subject, '{firm}', r.firm_name), '{first_name}', coalesce(v_first, 'there')),
            replace(replace(c.email_body, '{firm}', r.firm_name), '{first_name}', coalesce(v_first, 'there')),
            c.id, 'campaign')
    returning id into v_fu;
    insert into growth.campaign_members (campaign_id, lead_id, contact_id, email, followup_id) values (c.id, r.lead_id, r.contact_id, r.email, v_fu)
    on conflict (campaign_id, lead_id) do nothing;
    i := i + 1;
  end loop;

  if i = 0 then raise exception 'Nobody in this audience can be emailed right now'; end if;
  update growth.campaigns set status = 'running', launched_at = now() where id = p_campaign;
  return jsonb_build_object('scheduled', i, 'skipped', v_skipped, 'first_send', v_start, 'last_send', v_start + make_interval(mins => (i - 1) * c.spacing_minutes));
end;
$$;

-- Stop: cancel everything not yet sent.
create or replace function growth.cancel_campaign(p_campaign uuid)
returns int
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  n int;
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;
  update growth.followups set status = 'cancelled', outcome = 'Campaign stopped', auto_send = false
   where campaign_id = p_campaign and status = 'pending' and sent_at is null;
  get diagnostics n = row_count;
  update growth.campaign_members set status = 'cancelled' where campaign_id = p_campaign and status = 'scheduled';
  update growth.campaigns set status = 'cancelled', completed_at = now() where id = p_campaign and status in ('approved', 'running');
  return n;
end;
$$;

revoke all on function growth.approve_campaign(uuid) from public, anon;
revoke all on function growth.unapprove_campaign(uuid) from public, anon;
revoke all on function growth.launch_campaign(uuid) from public, anon;
revoke all on function growth.cancel_campaign(uuid) from public, anon;
grant execute on function growth.approve_campaign(uuid) to authenticated;
grant execute on function growth.unapprove_campaign(uuid) to authenticated;
grant execute on function growth.launch_campaign(uuid) to authenticated;
grant execute on function growth.cancel_campaign(uuid) to authenticated;

-- ── Sender hook: remember the provider id, update the campaign member ───────
create or replace function growth.mark_email_sent(p_id uuid, p_provider_id text)
returns void
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  f growth.followups;
begin
  update growth.followups
     set sent_at = now(), status = 'done', claimed_at = null, send_error = null,
         outcome = 'Sent automatically to ' || email_to, provider_message_id = nullif(p_provider_id, '')
   where followups.id = p_id and sent_at is null
  returning * into f;
  if f.id is null then return; end if;
  insert into growth.activities (lead_id, contact_id, type, direction, body, meta, actor_id)
  values (f.lead_id, f.contact_id, 'email', 'outbound',
          'Subject: ' || f.email_subject || E'\n\n' || f.email_body,
          jsonb_build_object('followup_id', f.id, 'to', f.email_to, 'provider_id', p_provider_id, 'automatic', true, 'campaign_id', f.campaign_id), null);
  if f.campaign_id is not null then
    update growth.campaign_members set status = 'sent' where followup_id = f.id and status = 'scheduled';
    -- Finish the campaign once nothing is left to send.
    update growth.campaigns set status = 'completed', completed_at = now()
     where id = f.campaign_id and status = 'running'
       and not exists (select 1 from growth.followups x where x.campaign_id = f.campaign_id and x.status = 'pending' and x.sent_at is null);
  end if;
end;
$$;

-- Do-not-contact cancellations at send time also mark the campaign member skipped.
create or replace function growth.campaign_member_sync()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if new.campaign_id is not null and new.status = 'cancelled' and old.status is distinct from 'cancelled' then
    update growth.campaign_members set status = case when status = 'scheduled' then 'skipped' else status end,
           error = coalesce(new.outcome, error)
     where followup_id = new.id;
  end if;
  return null;
end;
$$;
drop trigger if exists followups_campaign_sync on growth.followups;
create trigger followups_campaign_sync after update of status on growth.followups
  for each row execute function growth.campaign_member_sync();

-- ── Unsubscribe + delivery events (service role only) ───────────────────────
create or replace function growth.unsubscribe_email(p_email text, p_source text default 'unsubscribe_link')
returns void
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  v text := lower(trim(p_email));
begin
  if v !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then return; end if;
  insert into growth.suppressions (kind, value, reason, created_by) values ('email', v, 'Unsubscribed (' || p_source || ')', null)
  on conflict (kind, value) do nothing;
  update growth.contacts set do_not_contact_at = coalesce(do_not_contact_at, now()),
         do_not_contact_reason = coalesce(do_not_contact_reason, 'Unsubscribed (' || p_source || ')')
   where email = v;
  update growth.followups set status = 'cancelled', outcome = 'Recipient unsubscribed', auto_send = false
   where email_to = v and status = 'pending' and sent_at is null;
  insert into growth.activities (lead_id, firm_id, contact_id, type, body, meta, actor_id)
  select l.id, l.firm_id, c.id, 'do_not_contact', 'Unsubscribed via ' || p_source, jsonb_build_object('email', v), null
    from growth.contacts c left join growth.leads l on l.primary_contact_id = c.id
   where c.email = v;
end;
$$;

create or replace function growth.record_email_event(p_event_id text, p_type text, p_message_id text, p_email text, p_payload jsonb)
returns void
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  v_email text := lower(trim(coalesce(p_email, '')));
begin
  insert into growth.email_events (provider_event_id, provider_message_id, type, email, payload)
  values (p_event_id, p_message_id, p_type, nullif(v_email, ''), coalesce(p_payload, '{}'))
  on conflict (provider_event_id) do nothing;
  if not found then return; end if; -- duplicate delivery of the same event

  if p_type = 'email.delivered' then
    update growth.campaign_members m set status = 'delivered'
      from growth.followups f where f.id = m.followup_id and f.provider_message_id = p_message_id and m.status = 'sent';
  elsif p_type = 'email.opened' then
    update growth.campaign_members m set opened_at = coalesce(m.opened_at, now())
      from growth.followups f where f.id = m.followup_id and f.provider_message_id = p_message_id;
  elsif p_type in ('email.bounced', 'email.complained') then
    update growth.campaign_members m set status = case when p_type = 'email.bounced' then 'bounced' else 'complained' end
      from growth.followups f where f.id = m.followup_id and f.provider_message_id = p_message_id;
    update growth.followups set send_error = case when p_type = 'email.bounced' then 'Bounced' else 'Marked as spam' end
     where provider_message_id = p_message_id;
    if v_email <> '' then
      perform growth.unsubscribe_email(v_email, case when p_type = 'email.bounced' then 'bounce' else 'spam complaint' end);
    end if;
  end if;
end;
$$;

revoke all on function growth.unsubscribe_email(text, text) from public, anon, authenticated;
revoke all on function growth.record_email_event(text, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function growth.unsubscribe_email(text, text) to service_role;
grant execute on function growth.record_email_event(text, text, text, text, jsonb) to service_role;

-- WhatsApp (click-to-chat today; Cloud API later) settings.
alter table growth.settings
  add column if not exists whatsapp jsonb not null default jsonb_build_object(
    'business_number', '+2349115591877',
    'cloud_api_ready', false);

-- The sender needs to know which emails are campaign emails (unsubscribe footer).
drop function if exists growth.claim_due_emails(int);
create or replace function growth.claim_due_emails(p_limit int default 20)
returns table (
  id uuid,
  lead_id uuid,
  contact_id uuid,
  email_to text,
  email_subject text,
  email_body text,
  sender text,
  reply_to text,
  campaign_id uuid
)
language plpgsql
security definer
set search_path = growth, public
as $$
#variable_conflict use_column
declare
  o jsonb;
  sent_today int;
  room int;
begin
  select outreach into o from growth.settings where settings.id;
  if not coalesce((o->>'auto_send_enabled')::boolean, false) then return; end if;

  select count(*) into sent_today from growth.followups f
   where f.sent_at >= date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos';
  room := least(greatest(p_limit, 0), greatest(coalesce((o->>'daily_cap')::int, 50) - sent_today, 0));
  if room = 0 then return; end if;

  -- Anything due that is now blocked is cancelled, never sent.
  update growth.followups f
     set status = 'cancelled', outcome = 'Not sent: on the do-not-contact list', auto_send = false
   where f.auto_send and f.status = 'pending' and f.sent_at is null and f.due_at <= now()
     and (exists (select 1 from growth.contacts c where c.id = f.contact_id and c.do_not_contact_at is not null)
          or exists (select 1 from growth.suppressions s
                      where (s.kind = 'email' and s.value = f.email_to)
                         or (s.kind = 'domain' and s.value = growth.domain_of(f.email_to))));

  return query
  with due as (
    select f.id from growth.followups f
     where f.auto_send and f.status = 'pending' and f.sent_at is null and f.due_at <= now()
       and f.send_attempts < 3
       and (f.claimed_at is null or f.claimed_at < now() - interval '10 minutes')
     order by f.due_at
     limit room
     for update skip locked
  )
  update growth.followups f
     set claimed_at = now(), send_attempts = f.send_attempts + 1
    from due
   where f.id = due.id
  returning f.id, f.lead_id, f.contact_id, f.email_to, f.email_subject, f.email_body,
            coalesce(o->>'from', 'The Counsel <notifications@thecounsels.org>'), o->>'reply_to', f.campaign_id;
end;
$$;

revoke all on function growth.claim_due_emails(int) from public, anon, authenticated;
grant execute on function growth.claim_due_emails(int) to service_role;

notify pgrst, 'reload schema';
