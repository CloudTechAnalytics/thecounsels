-- ============================================================================
-- Migration 0220 — Counsel Growth AI: phone calls (person-made, app-organised).
--
--  * growth.call_list()  — who to ring, best first: overdue / due-today call
--    follow-ups, then leads emailed 7+ days ago with no reply and never
--    called, then other open leads with a number. Never do-not-contact.
--  * growth.leads_without_phone() — open leads that need a number added.
--  * growth.log_call(lead, outcome, notes, callback_at) — one step: records
--    the call on the lead, closes the open call follow-ups, and sets the
--    next step from the outcome (retry, call back, demo request, lost,
--    do-not-contact, wrong number).
--  * A cold-call script is seeded as a DRAFT knowledge document for John.
-- Calls themselves are made from John's own phone (tel: links) — no
-- telephony service, no automated or AI calling.
-- ============================================================================

create or replace function growth.lead_phone(p_lead uuid)
returns text
language sql
stable
security definer
set search_path = growth, public
as $$
  select coalesce(c.phone, f.public_phone)
    from growth.leads l
    join growth.firms f on f.id = l.firm_id
    left join growth.contacts c on c.id = l.primary_contact_id
   where l.id = p_lead;
$$;
revoke all on function growth.lead_phone(uuid) from public, anon;
grant execute on function growth.lead_phone(uuid) to authenticated;

create or replace function growth.call_list(p_limit int default 100)
returns table (
  lead_id uuid,
  firm_name text,
  city text,
  contact_name text,
  job_title text,
  phone text,
  stage text,
  score int,
  reason text,
  priority int,
  due_at timestamptz,
  last_call_at timestamptz,
  last_email_at timestamptz
)
language sql
stable
security definer
set search_path = growth, public
as $$
  with base as (
    select l.id, f.name, f.city, c.full_name, c.job_title, coalesce(c.phone, f.public_phone) as phone, l.stage, l.score,
           (select min(x.due_at) from growth.followups x where x.lead_id = l.id and x.status = 'pending' and x.channel = 'phone') as call_due,
           (select max(a.occurred_at) from growth.activities a where a.lead_id = l.id and a.type = 'call') as last_call,
           (select max(a.occurred_at) from growth.activities a where a.lead_id = l.id and a.type = 'email' and a.direction = 'outbound') as last_email,
           (select max(a.occurred_at) from growth.activities a where a.lead_id = l.id and a.direction = 'inbound') as last_inbound
      from growth.leads l
      join growth.firms f on f.id = l.firm_id
      left join growth.contacts c on c.id = l.primary_contact_id
     where growth.has_access()
       and l.stage not in ('customer', 'lost', 'disqualified')
       and coalesce(c.phone, f.public_phone) is not null
       and (c.id is null or c.do_not_contact_at is null)
       and not exists (select 1 from growth.suppressions s where s.kind = 'phone' and s.value = coalesce(c.phone, f.public_phone))
  )
  select b.id, b.name, b.city, b.full_name, b.job_title, b.phone, b.stage, b.score,
         case
           when b.call_due < date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos' then 'Call overdue'
           when b.call_due < (date_trunc('day', now() at time zone 'Africa/Lagos') + interval '1 day') at time zone 'Africa/Lagos' then 'Call due today'
           when b.last_email < now() - interval '7 days' and (b.last_inbound is null or b.last_inbound < b.last_email) and b.last_call is null then 'Emailed over a week ago, no reply'
           when b.call_due is not null then 'Call scheduled ' || to_char(b.call_due at time zone 'Africa/Lagos', 'DD Mon')
           when b.last_call is null then 'Never called'
           else 'Called before'
         end,
         case
           when b.call_due < (date_trunc('day', now() at time zone 'Africa/Lagos') + interval '1 day') at time zone 'Africa/Lagos' then 1
           when b.last_email < now() - interval '7 days' and (b.last_inbound is null or b.last_inbound < b.last_email) and b.last_call is null then 2
           when b.call_due is not null then 4
           when b.last_call is null then 3
           else 5
         end as priority,
         b.call_due, b.last_call, b.last_email
    from base b
   order by priority, b.call_due nulls last, b.score desc, b.name
   limit least(greatest(p_limit, 1), 500);
$$;
revoke all on function growth.call_list(int) from public, anon;
grant execute on function growth.call_list(int) to authenticated;

create or replace function growth.leads_without_phone(p_limit int default 200)
returns table (lead_id uuid, firm_id uuid, firm_name text, city text, website text, stage text, score int, contact_name text)
language sql
stable
security definer
set search_path = growth, public
as $$
  select l.id, f.id, f.name, f.city, f.website, l.stage, l.score, c.full_name
    from growth.leads l
    join growth.firms f on f.id = l.firm_id
    left join growth.contacts c on c.id = l.primary_contact_id
   where growth.has_access()
     and l.stage not in ('customer', 'lost', 'disqualified')
     and coalesce(c.phone, f.public_phone) is null
     and (c.id is null or c.do_not_contact_at is null)
   order by l.score desc, f.name
   limit least(greatest(p_limit, 1), 500);
$$;
revoke all on function growth.leads_without_phone(int) from public, anon;
grant execute on function growth.leads_without_phone(int) to authenticated;

-- outcome: spoke | no_answer | callback | wants_demo | not_interested | wrong_number | do_not_call
create or replace function growth.log_call(p_lead uuid, p_outcome text, p_notes text default null, p_callback_at timestamptz default null)
returns jsonb
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  l growth.leads;
  v_phone text;
  v_next text := null;
  v_label text;
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if p_outcome not in ('spoke', 'no_answer', 'callback', 'wants_demo', 'not_interested', 'wrong_number', 'do_not_call') then
    raise exception 'Unknown call outcome';
  end if;
  if p_outcome = 'callback' and p_callback_at is null then raise exception 'Choose when to call back'; end if;
  select * into l from growth.leads where id = p_lead for update;
  if l.id is null then raise exception 'Lead not found'; end if;
  v_phone := growth.lead_phone(p_lead);

  v_label := case p_outcome
    when 'spoke' then 'Spoke to them' when 'no_answer' then 'No answer' when 'callback' then 'Asked us to call back'
    when 'wants_demo' then 'Wants a demo' when 'not_interested' then 'Not interested' when 'wrong_number' then 'Wrong number'
    else 'Asked not to be called' end;

  insert into growth.activities (lead_id, firm_id, contact_id, type, direction, body, meta, actor_id)
  values (l.id, l.firm_id, l.primary_contact_id, 'call', 'outbound',
          v_label || coalesce(E'\n' || nullif(trim(p_notes), ''), ''),
          jsonb_build_object('outcome', p_outcome, 'phone', v_phone, 'callback_at', p_callback_at), auth.uid());

  -- The call happened: close any open call follow-ups for this lead.
  update growth.followups set status = 'done', outcome = v_label
   where lead_id = l.id and status = 'pending' and channel = 'phone';

  if p_outcome = 'no_answer' then
    insert into growth.followups (lead_id, contact_id, title, channel, due_at, priority, notes)
    values (l.id, l.primary_contact_id, 'Call again (no answer last time)', 'phone',
            date_trunc('day', now() at time zone 'Africa/Lagos') at time zone 'Africa/Lagos' + interval '2 days 10 hours', 'medium', nullif(trim(p_notes), ''));
    v_next := 'Try again in 2 days at 10:00';
  elsif p_outcome = 'callback' then
    insert into growth.followups (lead_id, contact_id, title, channel, due_at, priority, notes)
    values (l.id, l.primary_contact_id, 'Call back (they asked)', 'phone', p_callback_at, 'high', nullif(trim(p_notes), ''));
    v_next := 'Call back ' || to_char(p_callback_at at time zone 'Africa/Lagos', 'Dy DD Mon HH24:MI');
  elsif p_outcome = 'spoke' then
    update growth.leads set
      stage = case when stage in ('new', 'researched', 'qualified') then 'contacted' else stage end,
      interest_level = case when interest_level in ('none', 'aware') then 'replied' else interest_level end
     where id = l.id;
    insert into growth.followups (lead_id, contact_id, title, channel, due_at, priority, notes)
    values (l.id, l.primary_contact_id, 'Follow up after the call', 'email', now() + interval '1 day', 'medium', nullif(trim(p_notes), ''));
    v_next := 'Follow-up tomorrow';
  elsif p_outcome = 'wants_demo' then
    update growth.leads set
      stage = case when stage in ('new', 'researched', 'qualified', 'contacted') then 'engaged' else stage end,
      interest_level = 'demo_or_trial'
     where id = l.id;
    insert into growth.demo_bookings (lead_id, source, preferred_time, notes) values (l.id, 'other', nullif(trim(p_notes), ''), 'Requested on a phone call');
    insert into growth.followups (lead_id, contact_id, title, channel, due_at, priority)
    values (l.id, l.primary_contact_id, 'Send the demo invitation', 'email', now() + interval '2 hours', 'high');
    v_next := 'Demo request created; send the invitation today';
  elsif p_outcome = 'not_interested' then
    update growth.leads set stage = 'lost', lost_reason = 'not_a_fit', lost_note = coalesce(nullif(trim(p_notes), ''), 'Not interested (phone call)') where id = l.id;
    update growth.followups set status = 'cancelled', outcome = 'Lead lost' where lead_id = l.id and status = 'pending';
    v_next := 'Marked lost';
  elsif p_outcome = 'wrong_number' then
    update growth.contacts set phone_verified = false,
           notes = concat_ws(E'\n', notes, 'Wrong number reported ' || to_char(now(), 'DD Mon YYYY') || ': ' || coalesce(v_phone, ''))
     where id = l.primary_contact_id;
    insert into growth.followups (lead_id, contact_id, title, channel, due_at, priority)
    values (l.id, l.primary_contact_id, 'Find the correct phone number', 'other', now() + interval '1 day', 'low');
    v_next := 'Reminder to find the right number';
  elsif p_outcome = 'do_not_call' then
    if v_phone is not null then
      insert into growth.suppressions (kind, value, reason) values ('phone', v_phone, 'Asked not to be called')
      on conflict (kind, value) do nothing;
    end if;
    if l.primary_contact_id is not null then
      perform growth.set_do_not_contact(l.primary_contact_id, coalesce(nullif(trim(p_notes), ''), 'Asked not to be called'));
    end if;
    v_next := 'Do not contact';
  end if;

  return jsonb_build_object('next', v_next);
end;
$$;
revoke all on function growth.log_call(uuid, text, text, timestamptz) from public, anon;
grant execute on function growth.log_call(uuid, text, text, timestamptz) to authenticated;

-- Cold-call script: a DRAFT for John to review and publish.
insert into growth.knowledge_documents (title, category, status, source, tags, body)
select 'Cold call script', 'sales_script', 'draft', 'Draft based on the approved "1, 2 or 3?" email - review before using', array['call','phone','script'],
$t$Opener (10 seconds):
"Good morning, this is John Adeleke from The Counsel. Am I speaking with {name}? I'll be very quick - is now a bad time?"
If it is a bad time: "No problem - when is better?" Log it as "Call back" with that time.

Reason for the call:
"We make software that runs a law firm from one place. Managing partners keep telling us about three problems, and I'm curious which one is biggest for you: 1, court dates and adjournments; 2, hours worked that never get billed; or 3, staff admin like leave and payroll?"

Listen. Ask one follow-up question about their answer, e.g. "How do you track hearing dates today?"

Offer (pick one):
- "Could I show you how firms fix that in 15 minutes this week?"  (log: Wants a demo)
- "You can try it free for 30 days, no card needed, at thecounsels.org. Shall I email you the link?"  (log: Spoke to them)

If they are not interested: thank them and do not push. If they ask not to be called again, log "Asked not to be called".

Never promise prices, features or discounts that are not in the Knowledge Base.$t$
where not exists (select 1 from growth.knowledge_documents where title = 'Cold call script');

notify pgrst, 'reload schema';
