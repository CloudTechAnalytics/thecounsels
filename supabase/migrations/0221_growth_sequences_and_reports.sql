-- ============================================================================
-- Migration 0221 — Counsel Growth AI, Phase 5: sequences, sign-up sync, reports.
--
--  * growth.sequences / sequence_steps — reusable multi-step plans
--    (e.g. call today, email on day 3, call on day 7). Steps are calls,
--    emails (optionally sent automatically), WhatsApp or LinkedIn reminders.
--  * growth.sequence_enrollments — a lead on a sequence. Enrolling creates all
--    the steps as follow-ups up front (10:00 Lagos on each step's day), so they
--    show in Follow-ups / Calls like everything else.
--  * Automatic stops: when the lead replies (any inbound interaction), becomes
--    customer / lost / disqualified, or is marked do-not-contact, everything
--    still pending on that enrollment is cancelled.
--  * growth.sync_signup_stages() — moves leads linked to a sign-up to Trial or
--    Customer from the firm's REAL subscription (daily + on demand). It only
--    moves leads forward, never backwards.
--  * growth.report() — numbers for the Reports page, from real rows only.
-- ============================================================================

create table growth.sequences (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  description text,
  active boolean not null default false,
  stop_on_reply boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger sequences_touch before update on growth.sequences for each row execute function growth.touch_updated_at();

create table growth.sequence_steps (
  id uuid primary key default gen_random_uuid(),
  sequence_id uuid not null references growth.sequences(id) on delete cascade,
  position int not null,
  day_offset int not null default 0 check (day_offset between 0 and 365),
  channel text not null check (channel in ('email', 'phone', 'whatsapp', 'linkedin', 'other')),
  title text not null check (length(trim(title)) between 1 and 300),
  auto_send boolean not null default false,
  email_subject text,
  email_body text,
  check (not auto_send or (channel = 'email' and length(trim(coalesce(email_subject, ''))) > 0 and length(trim(coalesce(email_body, ''))) > 0)),
  unique (sequence_id, position)
);

create table growth.sequence_enrollments (
  id uuid primary key default gen_random_uuid(),
  sequence_id uuid not null references growth.sequences(id) on delete cascade,
  lead_id uuid not null references growth.leads(id) on delete cascade,
  status text not null default 'active' check (status in ('active', 'completed', 'stopped')),
  stop_reason text,
  enrolled_by uuid references public.profiles(id) on delete set null default auth.uid(),
  enrolled_at timestamptz not null default now(),
  ended_at timestamptz
);
create unique index sequence_enrollments_one_active on growth.sequence_enrollments (lead_id) where status = 'active';
create index sequence_enrollments_seq_idx on growth.sequence_enrollments (sequence_id, status);

alter table growth.followups
  add column if not exists enrollment_id uuid references growth.sequence_enrollments(id) on delete set null,
  add column if not exists sequence_step_id uuid references growth.sequence_steps(id) on delete set null;
create index if not exists followups_enrollment_idx on growth.followups (enrollment_id) where enrollment_id is not null;

alter table growth.sequences enable row level security;
alter table growth.sequence_steps enable row level security;
alter table growth.sequence_enrollments enable row level security;
create policy sequences_all on growth.sequences for all to authenticated using (growth.has_access()) with check (growth.has_access());
create policy sequence_steps_all on growth.sequence_steps for all to authenticated using (growth.has_access()) with check (growth.has_access());
create policy sequence_enrollments_select on growth.sequence_enrollments for select to authenticated using (growth.has_access());
grant select, insert, update, delete on growth.sequences, growth.sequence_steps to authenticated;
grant select on growth.sequence_enrollments to authenticated;
grant all on growth.sequences, growth.sequence_steps, growth.sequence_enrollments to service_role;
revoke all on growth.sequences, growth.sequence_steps, growth.sequence_enrollments from anon;

-- ── Enrol ───────────────────────────────────────────────────────────────────
create or replace function growth.enroll_in_sequence(p_sequence uuid, p_leads uuid[], p_start date default null)
returns jsonb
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  s growth.sequences;
  st record;
  r record;
  v_enr uuid;
  v_first text;
  v_email text;
  v_ok boolean;
  v_start date := coalesce(p_start, (now() at time zone 'Africa/Lagos')::date);
  v_enrolled int := 0;
  v_skipped jsonb := '[]'::jsonb;
  v_due timestamptz;
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into s from growth.sequences where id = p_sequence;
  if s.id is null then raise exception 'Sequence not found'; end if;
  if not s.active then raise exception 'Turn the sequence on before adding leads'; end if;
  if not exists (select 1 from growth.sequence_steps where sequence_id = s.id) then raise exception 'The sequence has no steps'; end if;

  for r in
    select l.id, l.stage, l.primary_contact_id, f.name as firm_name, c.full_name, c.do_not_contact_at,
           coalesce(c.email, f.public_email) as email
      from growth.leads l join growth.firms f on f.id = l.firm_id left join growth.contacts c on c.id = l.primary_contact_id
     where l.id = any(p_leads)
  loop
    if r.stage in ('customer', 'lost', 'disqualified') then
      v_skipped := v_skipped || jsonb_build_object('firm', r.firm_name, 'reason', 'Lead is closed'); continue;
    elsif r.do_not_contact_at is not null then
      v_skipped := v_skipped || jsonb_build_object('firm', r.firm_name, 'reason', 'Do not contact'); continue;
    elsif exists (select 1 from growth.sequence_enrollments e where e.lead_id = r.id and e.status = 'active') then
      v_skipped := v_skipped || jsonb_build_object('firm', r.firm_name, 'reason', 'Already on a sequence'); continue;
    end if;

    insert into growth.sequence_enrollments (sequence_id, lead_id) values (s.id, r.id) returning id into v_enr;
    v_first := nullif(split_part(regexp_replace(coalesce(r.full_name, ''), '^(mr|mrs|ms|dr|barr|chief|prof)\.?\s+', '', 'i'), ' ', 1), '');
    v_email := r.email;
    v_ok := v_email is not null and not exists (
      select 1 from growth.suppressions x where (x.kind = 'email' and x.value = v_email) or (x.kind = 'domain' and x.value = growth.domain_of(v_email)));

    for st in select * from growth.sequence_steps where sequence_id = s.id order by position loop
      v_due := ((v_start + st.day_offset)::timestamp + interval '10 hours') at time zone 'Africa/Lagos';
      -- A step due "today" but already past 10:00 is given two hours, so it is not overdue the moment it is created.
      if v_due < now() then v_due := now() + interval '2 hours'; end if;
      insert into growth.followups (lead_id, contact_id, title, channel, due_at, priority, auto_send, email_to, email_subject, email_body,
                                    template_key, enrollment_id, sequence_step_id, notes)
      values (r.id, r.primary_contact_id, s.name || ': ' || st.title, st.channel, v_due, 'medium',
              st.auto_send and v_ok,
              case when st.channel = 'email' then v_email end,
              case when st.channel = 'email' then replace(replace(st.email_subject, '{firm}', r.firm_name), '{first_name}', coalesce(v_first, 'there')) end,
              case when st.channel = 'email' then replace(replace(st.email_body, '{firm}', r.firm_name), '{first_name}', coalesce(v_first, 'there')) end,
              'sequence', v_enr, st.id,
              case when st.auto_send and not v_ok then 'Not sent automatically: no usable email address for this lead.' end);
    end loop;
    insert into growth.activities (lead_id, type, body, meta, actor_id)
    values (r.id, 'note', 'Added to the sequence "' || s.name || '"', jsonb_build_object('enrollment_id', v_enr, 'sequence_id', s.id), auth.uid());
    v_enrolled := v_enrolled + 1;
  end loop;
  return jsonb_build_object('enrolled', v_enrolled, 'skipped', v_skipped);
end;
$$;
revoke all on function growth.enroll_in_sequence(uuid, uuid[], date) from public, anon;
grant execute on function growth.enroll_in_sequence(uuid, uuid[], date) to authenticated;

-- ── Stop / complete ─────────────────────────────────────────────────────────
create or replace function growth.stop_enrollments(p_lead uuid, p_reason text)
returns int
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  n int := 0;
  e record;
begin
  for e in select id from growth.sequence_enrollments where lead_id = p_lead and status = 'active' loop
    update growth.followups set status = 'cancelled', outcome = 'Sequence stopped: ' || p_reason, auto_send = false
     where enrollment_id = e.id and status = 'pending';
    update growth.sequence_enrollments set status = 'stopped', stop_reason = p_reason, ended_at = now() where id = e.id;
    n := n + 1;
  end loop;
  return n;
end;
$$;
revoke all on function growth.stop_enrollments(uuid, text) from public, anon;

create or replace function growth.stop_enrollment(p_enrollment uuid)
returns void
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  v_lead uuid;
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select lead_id into v_lead from growth.sequence_enrollments where id = p_enrollment and status = 'active';
  if v_lead is null then return; end if;
  update growth.followups set status = 'cancelled', outcome = 'Sequence stopped by hand', auto_send = false
   where enrollment_id = p_enrollment and status = 'pending';
  update growth.sequence_enrollments set status = 'stopped', stop_reason = 'Stopped by hand', ended_at = now() where id = p_enrollment;
end;
$$;
revoke all on function growth.stop_enrollment(uuid) from public, anon;
grant execute on function growth.stop_enrollment(uuid) to authenticated;

-- A reply stops sequences that ask for it.
create or replace function growth.activities_stop_sequences()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if new.lead_id is not null and new.direction = 'inbound'
     and exists (select 1 from growth.sequence_enrollments e join growth.sequences s on s.id = e.sequence_id
                  where e.lead_id = new.lead_id and e.status = 'active' and s.stop_on_reply) then
    perform growth.stop_enrollments(new.lead_id, 'they replied');
  end if;
  if new.type = 'do_not_contact' and new.lead_id is not null then
    perform growth.stop_enrollments(new.lead_id, 'do not contact');
  end if;
  return null;
end;
$$;
drop trigger if exists activities_stop_sequences on growth.activities;
create trigger activities_stop_sequences after insert on growth.activities
  for each row execute function growth.activities_stop_sequences();

-- Closing a lead stops its sequence.
create or replace function growth.leads_stop_sequences()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if new.stage is distinct from old.stage and new.stage in ('customer', 'lost', 'disqualified') then
    perform growth.stop_enrollments(new.id, 'lead is now ' || new.stage);
  end if;
  return null;
end;
$$;
drop trigger if exists leads_stop_sequences on growth.leads;
create trigger leads_stop_sequences after update of stage on growth.leads
  for each row execute function growth.leads_stop_sequences();

-- When the last step is dealt with, the enrollment is complete.
create or replace function growth.followups_complete_enrollment()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if new.enrollment_id is not null and new.status <> 'pending'
     and not exists (select 1 from growth.followups x where x.enrollment_id = new.enrollment_id and x.status = 'pending') then
    update growth.sequence_enrollments set status = 'completed', ended_at = now() where id = new.enrollment_id and status = 'active';
  end if;
  return null;
end;
$$;
drop trigger if exists followups_complete_enrollment on growth.followups;
create trigger followups_complete_enrollment after update of status on growth.followups
  for each row execute function growth.followups_complete_enrollment();

-- ── Sign-up sync: Trial / Customer from the real subscription ───────────────
create or replace function growth.sync_signup_stages()
returns int
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  n int := 0;
  m int := 0;
begin
  -- Paying now -> Customer.
  update growth.leads l set stage = 'customer'
    from public.subscriptions s
   where s.organization_id = l.organization_id and s.status = 'active'
     and l.stage not in ('customer', 'lost', 'disqualified');
  get diagnostics n = row_count;
  -- On trial -> Trial (only forward, from earlier stages).
  update growth.leads l set stage = 'trial'
    from public.subscriptions s
   where s.organization_id = l.organization_id and s.status = 'trialing'
     and l.stage in ('new', 'researched', 'qualified', 'contacted', 'engaged', 'demo_booked');
  get diagnostics m = row_count;
  return n + m;
end;
$$;
revoke all on function growth.sync_signup_stages() from public, anon;
grant execute on function growth.sync_signup_stages() to authenticated, service_role;

do $$
begin
  perform cron.unschedule('growth-sync-signups') where exists (select 1 from cron.job where jobname = 'growth-sync-signups');
  perform cron.schedule('growth-sync-signups', '15 5 * * *', 'select growth.sync_signup_stages();');
end;
$$;

-- ── Reports ─────────────────────────────────────────────────────────────────
create or replace function growth.report(p_from timestamptz, p_to timestamptz)
returns jsonb
language plpgsql
stable
security definer
set search_path = growth, public
as $$
declare
  v jsonb;
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;
  with reached as (
    select a.lead_id, coalesce(a.meta->>'to', a.meta->>'stage') as stage
      from growth.activities a where a.type in ('stage_change', 'created', 'imported') and a.lead_id is not null
  ),
  lead_flags as (
    select l.id, l.source, l.created_at, l.stage,
           exists (select 1 from growth.activities a where a.lead_id = l.id and a.direction = 'outbound' and a.type in ('email', 'call', 'whatsapp', 'linkedin', 'followup_done')) as touched,
           exists (select 1 from growth.activities a where a.lead_id = l.id and a.direction = 'inbound') or l.interest_level in ('replied', 'meeting_requested', 'demo_or_trial') as replied,
           exists (select 1 from reached r where r.lead_id = l.id and r.stage in ('demo_booked')) or exists (select 1 from growth.demo_bookings d where d.lead_id = l.id) as demo,
           exists (select 1 from reached r where r.lead_id = l.id and r.stage = 'trial')
             or exists (select 1 from public.subscriptions s where s.organization_id = l.organization_id) as trial,
           l.stage = 'customer' or exists (select 1 from public.subscriptions s where s.organization_id = l.organization_id and s.status = 'active') as customer
      from growth.leads l
  )
  select jsonb_build_object(
    'channels', (select coalesce(jsonb_agg(x order by x->>'leads' desc), '[]') from (
        select jsonb_build_object('source', source, 'leads', count(*), 'touched', count(*) filter (where touched),
                 'replied', count(*) filter (where replied), 'demo', count(*) filter (where demo),
                 'trial', count(*) filter (where trial), 'customer', count(*) filter (where customer)) as x
          from lead_flags group by source) t),
    'calls', (select jsonb_build_object(
        'total', count(*),
        'by_outcome', coalesce((select jsonb_object_agg(o, n) from (select a2.meta->>'outcome' o, count(*) n from growth.activities a2
                                 where a2.type = 'call' and a2.occurred_at >= p_from and a2.occurred_at < p_to and a2.meta ? 'outcome' group by 1) z), '{}'))
        from growth.activities a where a.type = 'call' and a.occurred_at >= p_from and a.occurred_at < p_to),
    'emails_sent', (select count(*) from growth.followups where sent_at >= p_from and sent_at < p_to),
    'emails_logged', (select count(*) from growth.activities where type = 'email' and direction = 'outbound' and occurred_at >= p_from and occurred_at < p_to),
    'replies', (select count(distinct lead_id) from growth.activities where direction = 'inbound' and occurred_at >= p_from and occurred_at < p_to),
    'followups', (select jsonb_build_object(
        'done', count(*) filter (where status = 'done' and completed_at >= p_from and completed_at < p_to),
        'done_on_time', count(*) filter (where status = 'done' and completed_at >= p_from and completed_at < p_to and completed_at <= due_at + interval '1 day'),
        'skipped', count(*) filter (where status = 'skipped' and completed_at >= p_from and completed_at < p_to),
        'overdue_now', count(*) filter (where status = 'pending' and due_at < now())) from growth.followups),
    'campaigns', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'status', c.status, 'launched_at', c.launched_at,
        'recipients', (select count(*) from growth.campaign_members m where m.campaign_id = c.id),
        'sent', (select count(*) from growth.campaign_members m where m.campaign_id = c.id and m.status in ('sent', 'delivered', 'bounced', 'complained')),
        'bounced', (select count(*) from growth.campaign_members m where m.campaign_id = c.id and m.status in ('bounced', 'complained')),
        'replied', (select count(distinct m.lead_id) from growth.campaign_members m join growth.activities a on a.lead_id = m.lead_id
                     where m.campaign_id = c.id and a.direction = 'inbound' and a.occurred_at >= coalesce(c.launched_at, c.created_at)))
        order by c.created_at desc), '[]') from growth.campaigns c where c.status <> 'draft'),
    'sequences', (select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'active', s.active,
        'enrolled', (select count(*) from growth.sequence_enrollments e where e.sequence_id = s.id),
        'running', (select count(*) from growth.sequence_enrollments e where e.sequence_id = s.id and e.status = 'active'),
        'replied', (select count(*) from growth.sequence_enrollments e where e.sequence_id = s.id and e.stop_reason = 'they replied'))
        order by s.created_at), '[]') from growth.sequences s),
    'signups', (select jsonb_build_object(
        'linked', count(*),
        'trialing', count(*) filter (where s.status = 'trialing'),
        'paying', count(*) filter (where s.status = 'active'),
        'expired', count(*) filter (where s.status in ('expired', 'cancelled', 'past_due', 'suspended')))
        from growth.leads l join public.subscriptions s on s.organization_id = l.organization_id),
    'trials_ending', (select coalesce(jsonb_agg(jsonb_build_object('lead_id', l.id, 'firm', f.name, 'ends', s.trial_ends_at) order by s.trial_ends_at), '[]')
        from growth.leads l join growth.firms f on f.id = l.firm_id join public.subscriptions s on s.organization_id = l.organization_id
       where s.status = 'trialing' and s.trial_ends_at < now() + interval '7 days'),
    'stage_days', (select coalesce(jsonb_object_agg(stage, days), '{}') from (
        select stage, round(avg(extract(epoch from (now() - stage_changed_at)) / 86400)) as days
          from growth.leads where stage not in ('customer', 'lost', 'disqualified') group by stage) d),
    'stale', (select count(*) from growth.leads l where l.stage not in ('customer', 'lost', 'disqualified')
               and not exists (select 1 from growth.followups x where x.lead_id = l.id and x.status = 'pending')
               and coalesce(l.last_interaction_at, l.created_at) < now() - interval '14 days'),
    'uncalled_unreplied', (select count(*) from growth.call_list(500) c where c.priority = 2)
  ) into v;
  return v;
end;
$$;
revoke all on function growth.report(timestamptz, timestamptz) from public, anon;
grant execute on function growth.report(timestamptz, timestamptz) to authenticated;

-- ── A starter sequence (OFF, emails manual until John approves wording) ─────
with s as (
  insert into growth.sequences (name, description, active, stop_on_reply)
  select 'After a cold email: call, email, call', 'For firms that got the "1, 2 or 3?" email and have not replied. Stops as soon as they reply.', false, true
  where not exists (select 1 from growth.sequences where name = 'After a cold email: call, email, call')
  returning id
)
insert into growth.sequence_steps (sequence_id, position, day_offset, channel, title, auto_send, email_subject, email_body)
select s.id, x.p, x.d, x.c, x.t, false, x.subj, x.body
  from s, (values
    (1, 0, 'phone', 'Call: did they see our email?', null, null),
    (2, 3, 'email', 'Short email after the call', 'Following our call: The Counsel for {firm}',
     E'Hello {first_name},\n\nThank you for your time on the phone. As promised, here is the link to try The Counsel free for 30 days, no card needed: https://thecounsels.org\n\nIf a 15-minute walkthrough would help, just reply with a time that suits you.\n\nJohn Adeleke\nFounder, The Counsel'),
    (3, 7, 'phone', 'Second call: offer a 15-minute walkthrough', null, null)
  ) as x(p, d, c, t, subj, body);

notify pgrst, 'reload schema';
