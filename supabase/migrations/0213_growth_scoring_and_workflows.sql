-- ============================================================================
-- Migration 0213 — Counsel Growth AI, Phase 1: scoring, history and RPCs.
--
--  * Lead score (0–100) is computed in ONE place (growth.score_lead) from the
--    weights in growth.settings, on every lead write and whenever the firm or
--    contact facts it depends on change. Each factor stores its points and a
--    plain-English reason. It measures fit + engagement, NOT buying intent.
--  * Every stage change / reassignment / signup link is written to
--    growth.activities by a trigger, so no UI path can skip the history.
--  * Follow-ups keep leads.next_followup_at in sync; "overdue" is derived
--    (pending and due_at < now()), so no cron job is needed.
--  * RPCs: create_lead, import_leads, undo_import, overview, unlinked_signups,
--    is_contactable, set_do_not_contact, clear_do_not_contact.
-- All RPCs check growth.has_access() themselves (they are security definer).
-- ============================================================================

-- Weights must add up to 100.
alter table growth.settings add constraint settings_weights_total check (
  coalesce((scoring->'weights'->>'firm_fit')::int, 0)
  + coalesce((scoring->'weights'->>'size_fit')::int, 0)
  + coalesce((scoring->'weights'->>'pain')::int, 0)
  + coalesce((scoring->'weights'->>'decision_maker')::int, 0)
  + coalesce((scoring->'weights'->>'verified_contact')::int, 0)
  + coalesce((scoring->'weights'->>'interest')::int, 0) = 100);

create or replace function growth.size_band_for(p_lawyers int)
returns text
language sql
immutable
as $$
  select case
    when p_lawyers is null or p_lawyers <= 0 then null
    when p_lawyers = 1 then 'solo'
    when p_lawyers <= 5 then '2-5'
    when p_lawyers <= 15 then '6-15'
    when p_lawyers <= 50 then '16-50'
    when p_lawyers <= 200 then '51-200'
    else '200+' end;
$$;

-- ── Scoring ─────────────────────────────────────────────────────────────────
create or replace function growth.score_lead(p_lead growth.leads)
returns jsonb
language plpgsql
stable
security definer
set search_path = growth, public
as $$
declare
  s jsonb;
  w jsonb;
  f growth.firms;
  c growth.contacts;
  items jsonb := '[]'::jsonb;
  total int := 0;
  mx numeric;
  pts numeric;
  reason text;
  band text;
  dm_name text;
  n int;
begin
  select scoring into s from growth.settings where id;
  w := s->'weights';
  select * into f from growth.firms where id = p_lead.firm_id;
  if p_lead.primary_contact_id is not null then
    select * into c from growth.contacts where id = p_lead.primary_contact_id;
  end if;

  -- 1. Target law firm fit: type (60%) + target country (40%).
  mx := coalesce((w->>'firm_fit')::numeric, 0);
  if f.firm_type in ('law_firm', 'chambers') then
    pts := mx * 0.6; reason := 'A law firm';
  elsif f.firm_type = 'legal_department' then
    pts := mx * 0.3; reason := 'An in-house legal department (partial fit)';
  else
    pts := 0; reason := 'Not recorded as a law firm';
  end if;
  if f.country is null then
    reason := reason || '; country not recorded';
  elsif coalesce(s->'target_countries', '[]'::jsonb) ? f.country then
    pts := pts + mx * 0.4; reason := reason || ' in a target country (' || f.country || ')';
  else
    reason := reason || '; ' || f.country || ' is not a target country';
  end if;
  items := items || jsonb_build_object('key', 'firm_fit', 'label', 'Target law firm fit', 'points', round(pts), 'max', mx, 'reason', reason);
  total := total + round(pts)::int;

  -- 2. Firm size fit.
  mx := coalesce((w->>'size_fit')::numeric, 0);
  band := coalesce(f.size_band, growth.size_band_for(f.lawyer_count));
  if band is null then
    pts := 0; reason := 'Firm size not recorded';
  elsif coalesce(s->'ideal_sizes', '[]'::jsonb) ? band then
    pts := mx; reason := 'Size ' || band || ' is an ideal fit for our plans';
  elsif coalesce(s->'partial_sizes', '[]'::jsonb) ? band then
    pts := mx * 0.5; reason := 'Size ' || band || ' is a partial fit';
  else
    pts := 0; reason := 'Size ' || band || ' is outside our target sizes';
  end if;
  if band is not null and f.size_band is null then reason := reason || ' (from lawyer count)'; end if;
  items := items || jsonb_build_object('key', 'size_fit', 'label', 'Firm size fit', 'points', round(pts), 'max', mx, 'reason', reason);
  total := total + round(pts)::int;

  -- 3. Demonstrated operational pain (recorded by a person).
  mx := coalesce((w->>'pain')::numeric, 0);
  n := coalesce(cardinality(p_lead.pain_points), 0);
  if n = 0 then
    pts := 0; reason := 'No operational pain recorded yet';
  elsif n = 1 then
    pts := mx * 0.6; reason := 'One pain point recorded: ' || p_lead.pain_points[1];
  else
    pts := mx; reason := n || ' pain points recorded: ' || array_to_string(p_lead.pain_points[1:3], ', ') || case when n > 3 then '…' else '' end;
  end if;
  items := items || jsonb_build_object('key', 'pain', 'label', 'Demonstrated operational pain', 'points', round(pts), 'max', mx, 'reason', reason);
  total := total + round(pts)::int;

  -- 4. Decision-maker identified.
  mx := coalesce((w->>'decision_maker')::numeric, 0);
  if c.id is not null and c.is_decision_maker then
    pts := mx; reason := c.full_name || coalesce(' (' || nullif(c.job_title, '') || ')', '') || ' is a decision-maker';
  else
    select x.full_name into dm_name from growth.contacts x
      where x.firm_id = p_lead.firm_id and x.is_decision_maker and x.archived_at is null
      order by x.created_at limit 1;
    if dm_name is not null then
      pts := mx; reason := dm_name || ' at the firm is a decision-maker';
    elsif c.id is not null then
      pts := 0; reason := 'The main contact is not marked as a decision-maker';
    else
      pts := 0; reason := 'No contact recorded';
    end if;
  end if;
  items := items || jsonb_build_object('key', 'decision_maker', 'label', 'Decision-maker identified', 'points', round(pts), 'max', mx, 'reason', reason);
  total := total + round(pts)::int;

  -- 5. Verified contact details.
  mx := coalesce((w->>'verified_contact')::numeric, 0);
  if c.id is null then
    pts := 0; reason := 'No main contact';
  elsif c.email_verified or c.phone_verified then
    pts := mx; reason := 'Verified ' || concat_ws(' and ',
      case when c.email_verified then 'email' end, case when c.phone_verified then 'phone' end);
  elsif c.email is not null or c.phone is not null then
    pts := mx * 0.3; reason := 'Contact details recorded but not verified';
  else
    pts := 0; reason := 'No email or phone for the main contact';
  end if;
  items := items || jsonb_build_object('key', 'verified_contact', 'label', 'Verified contact details', 'points', round(pts), 'max', mx, 'reason', reason);
  total := total + round(pts)::int;

  -- 6. Demonstrated interest.
  mx := coalesce((w->>'interest')::numeric, 0);
  case p_lead.interest_level
    when 'demo_or_trial' then pts := mx; reason := 'Asked for a demo or started a trial';
    when 'meeting_requested' then pts := mx * 0.75; reason := 'Asked to meet or talk';
    when 'replied' then pts := mx * 0.5; reason := 'Replied to us';
    when 'aware' then pts := mx * 0.25; reason := 'Aware of The Counsel (e.g. viewed, followed, liked)';
    else pts := 0; reason := 'No interest shown yet';
  end case;
  items := items || jsonb_build_object('key', 'interest', 'label', 'Demonstrated interest', 'points', round(pts), 'max', mx, 'reason', reason);
  total := total + round(pts)::int;

  return jsonb_build_object(
    'score', least(100, greatest(0, total)),
    'version', coalesce((s->>'version')::int, 1),
    'breakdown', items);
end;
$$;

revoke all on function growth.score_lead(growth.leads) from public, anon;

-- ── Lead triggers ───────────────────────────────────────────────────────────
create or replace function growth.leads_before_write()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  r jsonb;
begin
  if tg_op = 'INSERT' or new.stage is distinct from old.stage then
    new.stage_changed_at := now();
    new.closed_at := case when new.stage in ('customer', 'lost', 'disqualified') then now() end;
  end if;
  if new.stage <> 'lost' then
    new.lost_reason := null;
    new.lost_note := null;
  end if;
  r := growth.score_lead(new);
  new.score := (r->>'score')::int;
  new.score_version := (r->>'version')::int;
  if tg_op = 'INSERT' or new.score is distinct from old.score or r->'breakdown' is distinct from old.score_breakdown then
    new.score_updated_at := now();
  end if;
  new.score_breakdown := r->'breakdown';
  new.updated_at := now();
  return new;
end;
$$;

create trigger leads_before_write before insert or update on growth.leads
  for each row execute function growth.leads_before_write();

create or replace function growth.leads_after_write()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if tg_op = 'INSERT' then
    insert into growth.activities (lead_id, firm_id, contact_id, type, meta, actor_id)
    values (new.id, new.firm_id, new.primary_contact_id,
            case when new.import_batch_id is not null then 'imported' else 'created' end,
            jsonb_build_object('stage', new.stage, 'source', new.source), auth.uid());
  else
    if new.stage is distinct from old.stage then
      insert into growth.activities (lead_id, firm_id, type, meta, actor_id)
      values (new.id, new.firm_id, 'stage_change',
              jsonb_build_object('from', old.stage, 'to', new.stage, 'lost_reason', new.lost_reason), auth.uid());
    end if;
    if new.owner_id is distinct from old.owner_id then
      insert into growth.activities (lead_id, firm_id, type, meta, actor_id)
      values (new.id, new.firm_id, 'assignment', jsonb_build_object('from', old.owner_id, 'to', new.owner_id), auth.uid());
    end if;
    if new.organization_id is distinct from old.organization_id then
      insert into growth.activities (lead_id, firm_id, type, meta, actor_id)
      values (new.id, new.firm_id, 'linked_signup',
              jsonb_build_object('from', old.organization_id, 'to', new.organization_id), auth.uid());
    end if;
  end if;
  -- Keep the firm linked to the same signup.
  if new.organization_id is not null then
    update growth.firms set organization_id = new.organization_id
     where id = new.firm_id and organization_id is distinct from new.organization_id;
  end if;
  return null;
end;
$$;

create trigger leads_after_write after insert or update on growth.leads
  for each row execute function growth.leads_after_write();

-- Re-score when the facts a score depends on change. A no-op update fires
-- leads_before_write, which recomputes the score.
create or replace function growth.rescore_firm_leads(p_firm uuid)
returns void
language sql
security definer
set search_path = growth, public
as $$
  update growth.leads set score_version = score_version where firm_id = p_firm;
$$;
revoke all on function growth.rescore_firm_leads(uuid) from public, anon;

create or replace function growth.firms_after_update()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  perform growth.rescore_firm_leads(new.id);
  return null;
end;
$$;

create trigger firms_rescore after update of firm_type, country, size_band, lawyer_count on growth.firms
  for each row execute function growth.firms_after_update();

create or replace function growth.contacts_after_write()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if tg_op in ('INSERT', 'UPDATE') and new.firm_id is not null then
    perform growth.rescore_firm_leads(new.firm_id);
  end if;
  if tg_op in ('UPDATE', 'DELETE') and old.firm_id is not null
     and (tg_op = 'DELETE' or old.firm_id is distinct from new.firm_id) then
    perform growth.rescore_firm_leads(old.firm_id);
  end if;
  return null;
end;
$$;

create trigger contacts_rescore_ins after insert on growth.contacts
  for each row execute function growth.contacts_after_write();
create trigger contacts_rescore_upd after update of firm_id, is_decision_maker, email, email_verified, phone, phone_verified, full_name, job_title, archived_at on growth.contacts
  for each row execute function growth.contacts_after_write();
create trigger contacts_rescore_del after delete on growth.contacts
  for each row execute function growth.contacts_after_write();

-- Changing the scoring settings re-scores every lead.
create or replace function growth.settings_after_update()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  update growth.leads set score_version = score_version;
  return null;
end;
$$;

create or replace function growth.settings_before_update()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  if new.scoring is distinct from old.scoring then
    new.scoring := jsonb_set(new.scoring, '{version}', to_jsonb(coalesce((old.scoring->>'version')::int, 1) + 1));
  end if;
  return new;
end;
$$;

create trigger settings_before_update before update on growth.settings
  for each row execute function growth.settings_before_update();
create trigger settings_rescore after update of scoring on growth.settings
  for each row execute function growth.settings_after_update();

-- ── Activities: interactions bump last_interaction_at ───────────────────────
create or replace function growth.activities_after_insert()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if new.lead_id is not null and new.type in ('call', 'email', 'linkedin', 'whatsapp', 'meeting', 'followup_done') then
    update growth.leads
       set last_interaction_at = greatest(coalesce(last_interaction_at, new.occurred_at), new.occurred_at)
     where id = new.lead_id;
  end if;
  return null;
end;
$$;

create trigger activities_after_insert after insert on growth.activities
  for each row execute function growth.activities_after_insert();

-- ── Follow-ups ──────────────────────────────────────────────────────────────
create or replace function growth.followups_before_write()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status in ('done', 'skipped') then
      new.completed_at := coalesce(new.completed_at, now());
      new.completed_by := coalesce(new.completed_by, auth.uid());
    else
      new.completed_at := null;
      new.completed_by := null;
    end if;
  end if;
  if tg_op = 'INSERT' and new.owner_id is null then
    select owner_id into new.owner_id from growth.leads where id = new.lead_id;
  end if;
  return new;
end;
$$;

create trigger followups_before_write before insert or update on growth.followups
  for each row execute function growth.followups_before_write();

create or replace function growth.sync_next_followup(p_lead uuid)
returns void
language sql
security definer
set search_path = growth, public
as $$
  update growth.leads l
     set next_followup_at = x.next_due
    from (select min(due_at) as next_due from growth.followups where lead_id = p_lead and status = 'pending') x
   where l.id = p_lead and l.next_followup_at is distinct from x.next_due;
$$;
revoke all on function growth.sync_next_followup(uuid) from public, anon;

create or replace function growth.followups_after_write()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if tg_op = 'DELETE' then
    perform growth.sync_next_followup(old.lead_id);
    return null;
  end if;
  perform growth.sync_next_followup(new.lead_id);
  if tg_op = 'UPDATE' and old.lead_id is distinct from new.lead_id then
    perform growth.sync_next_followup(old.lead_id);
  end if;
  if new.status = 'done' and (tg_op = 'INSERT' or old.status is distinct from 'done') then
    insert into growth.activities (lead_id, contact_id, type, body, meta, actor_id)
    values (new.lead_id, new.contact_id, 'followup_done', new.title,
            jsonb_build_object('followup_id', new.id, 'channel', new.channel, 'outcome', new.outcome), auth.uid());
  end if;
  return null;
end;
$$;

create trigger followups_after_write after insert or update or delete on growth.followups
  for each row execute function growth.followups_after_write();

-- ── Consent / do-not-contact ────────────────────────────────────────────────
create or replace function growth.is_contactable(p_contact uuid, p_channel text default 'any')
returns boolean
language plpgsql
stable
security definer
set search_path = growth, public
as $$
declare
  c growth.contacts;
  latest text;
begin
  if not growth.has_access() then return false; end if;
  select * into c from growth.contacts where id = p_contact;
  if c.id is null then return false; end if;
  if exists (
    select 1 from growth.suppressions s
     where (s.kind = 'email' and s.value = c.email)
        or (s.kind = 'phone' and s.value = c.phone)
        or (s.kind = 'domain' and s.value = growth.domain_of(c.email))) then
    return false;
  end if;
  select status into latest from growth.contact_consents
   where contact_id = p_contact and (channel = p_channel or channel = 'any' or p_channel = 'any')
   order by captured_at desc limit 1;
  return coalesce(latest, 'granted') <> 'withdrawn';
end;
$$;

revoke all on function growth.is_contactable(uuid, text) from public, anon;
grant execute on function growth.is_contactable(uuid, text) to authenticated, service_role;

create or replace function growth.set_do_not_contact(p_contact uuid, p_reason text default null)
returns void
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  c growth.contacts;
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;
  select * into c from growth.contacts where id = p_contact;
  if c.id is null then raise exception 'Contact not found'; end if;
  if c.email is not null then
    insert into growth.suppressions (kind, value, reason) values ('email', c.email, coalesce(p_reason, 'Do not contact'))
    on conflict (kind, value) do nothing;
  end if;
  if c.phone is not null then
    insert into growth.suppressions (kind, value, reason) values ('phone', c.phone, coalesce(p_reason, 'Do not contact'))
    on conflict (kind, value) do nothing;
  end if;
  insert into growth.contact_consents (contact_id, channel, basis, status, source, evidence)
  values (p_contact, 'any', 'consent', 'withdrawn', 'do_not_contact', p_reason);
  -- Nothing still scheduled may reach them.
  update growth.followups f set status = 'cancelled', outcome = 'Contact asked not to be contacted'
   where f.status = 'pending'
     and (f.contact_id = p_contact
          or f.lead_id in (select id from growth.leads where primary_contact_id = p_contact));
  if exists (select 1 from growth.leads where primary_contact_id = p_contact) then
    insert into growth.activities (firm_id, contact_id, lead_id, type, body, actor_id)
    select c.firm_id, p_contact, l.id, 'do_not_contact', p_reason, auth.uid()
      from growth.leads l where l.primary_contact_id = p_contact;
  else
    insert into growth.activities (firm_id, contact_id, type, body, actor_id)
    values (c.firm_id, p_contact, 'do_not_contact', p_reason, auth.uid());
  end if;
end;
$$;

revoke all on function growth.set_do_not_contact(uuid, text) from public, anon;
grant execute on function growth.set_do_not_contact(uuid, text) to authenticated;

create or replace function growth.clear_do_not_contact(p_contact uuid)
returns void
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  c growth.contacts;
begin
  if not growth.can_admin() then raise exception 'Only a platform owner or administrator can lift a do-not-contact' using errcode = '42501'; end if;
  select * into c from growth.contacts where id = p_contact;
  if c.id is null then raise exception 'Contact not found'; end if;
  delete from growth.suppressions
   where (kind = 'email' and value = c.email) or (kind = 'phone' and value = c.phone);
  insert into growth.activities (firm_id, contact_id, type, body, meta, actor_id)
  values (c.firm_id, p_contact, 'consent', 'Do-not-contact lifted (suppression removed). A withdrawn consent stays on record until new consent is captured.',
          jsonb_build_object('action', 'suppression_removed'), auth.uid());
end;
$$;

revoke all on function growth.clear_do_not_contact(uuid) from public, anon;
grant execute on function growth.clear_do_not_contact(uuid) to authenticated;

-- ── create_lead: firm (new or existing) + contact (optional) + lead, atomically
create or replace function growth.create_lead(p_firm jsonb, p_contact jsonb, p_lead jsonb)
returns uuid
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  v_firm uuid;
  v_contact uuid;
  v_lead uuid;
  fr growth.firms;
  cr growth.contacts;
  lr growth.leads;
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;

  if nullif(p_firm->>'id', '') is not null then
    v_firm := (p_firm->>'id')::uuid;
    if not exists (select 1 from growth.firms where id = v_firm) then raise exception 'Firm not found'; end if;
  else
    fr := jsonb_populate_record(null::growth.firms, p_firm);
    insert into growth.firms (name, firm_type, website, country, city, size_band, lawyer_count, practice_areas,
                              public_email, public_phone, linkedin_url, research_source, researched_at, research_confidence, notes)
    values (fr.name, coalesce(fr.firm_type, 'law_firm'), fr.website, fr.country, fr.city, fr.size_band, fr.lawyer_count,
            coalesce(fr.practice_areas, '{}'), fr.public_email, fr.public_phone, fr.linkedin_url, fr.research_source,
            fr.researched_at, fr.research_confidence, fr.notes)
    returning id into v_firm;
  end if;

  if p_contact is not null and nullif(p_contact->>'id', '') is not null then
    v_contact := (p_contact->>'id')::uuid;
    update growth.contacts set firm_id = coalesce(firm_id, v_firm) where id = v_contact;
  elsif p_contact is not null and nullif(trim(p_contact->>'full_name'), '') is not null then
    cr := jsonb_populate_record(null::growth.contacts, p_contact);
    insert into growth.contacts (firm_id, full_name, job_title, is_decision_maker, email, email_verified, phone,
                                 phone_verified, linkedin_url, country, city, source, notes)
    values (v_firm, cr.full_name, cr.job_title, coalesce(cr.is_decision_maker, false), cr.email, coalesce(cr.email_verified, false),
            cr.phone, coalesce(cr.phone_verified, false), cr.linkedin_url, cr.country, cr.city, cr.source, cr.notes)
    returning id into v_contact;
  end if;

  lr := jsonb_populate_record(null::growth.leads, p_lead);
  insert into growth.leads (firm_id, primary_contact_id, stage, lost_reason, owner_id, source, source_detail, pain_points,
                            interest_level, expected_plan_id, expected_seats, estimated_mrr, tags, research_notes)
  values (v_firm, v_contact, coalesce(lr.stage, 'new'), lr.lost_reason, lr.owner_id, coalesce(lr.source, 'other'), lr.source_detail,
          coalesce(lr.pain_points, '{}'), coalesce(lr.interest_level, 'none'), lr.expected_plan_id, lr.expected_seats,
          lr.estimated_mrr, coalesce(lr.tags, '{}'), lr.research_notes)
  returning id into v_lead;
  return v_lead;
exception
  when unique_violation then
    if sqlerrm like '%leads_one_open_per_firm%' then
      raise exception 'This firm already has an open lead. Open that lead instead of creating another.' using errcode = '23505';
    elsif sqlerrm like '%contacts_email_key%' then
      raise exception 'A contact with this email already exists. Pick the existing contact instead.' using errcode = '23505';
    elsif sqlerrm like '%firms_domain_key%' then
      raise exception 'A firm with this website domain already exists. Pick the existing firm instead.' using errcode = '23505';
    end if;
    raise;
end;
$$;

revoke all on function growth.create_lead(jsonb, jsonb, jsonb) from public, anon;
grant execute on function growth.create_lead(jsonb, jsonb, jsonb) to authenticated;

-- ── import_leads: bulk import with duplicate matching, per-row report ───────
-- Each row (already cleaned by the browser, re-checked here):
--   firm_name*, firm_type, website, firm_email (the firm's own general inbox),
--   country, city, size_band, lawyer_count, practice_areas[],
--   contact_name, job_title, email, phone, linkedin_url,
--   is_decision_maker, source, source_detail, stage, interest_level, tags[],
--   pain_points[], notes
-- Matching: contact by email → its firm; else firm by domain (website, or the
-- contact's non-webmail email domain); else firm by normalised name (+ same
-- country when both known). A firm that already has an open lead is MERGED
-- (blanks filled, contact attached, note added), never duplicated.
create or replace function growth.import_leads(p_rows jsonb, p_file_name text default null, p_owner uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  v_batch uuid;
  r jsonb;
  i int;
  v_email text;
  v_firm_email text;
  v_domain text;
  v_firm uuid;
  v_contact uuid;
  v_lead uuid;
  v_stage text;
  v_source text;
  v_interest text;
  v_created int := 0;
  v_merged int := 0;
  v_skipped int := 0;
  v_report jsonb := '[]'::jsonb;
  v_status text;
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;
  if jsonb_typeof(p_rows) <> 'array' then raise exception 'Rows must be a JSON array'; end if;
  if jsonb_array_length(p_rows) > 2000 then raise exception 'Import at most 2,000 rows at a time'; end if;

  insert into growth.import_batches (file_name, row_count) values (left(p_file_name, 200), jsonb_array_length(p_rows))
  returning id into v_batch;

  for r, i in select value, ordinality::int from jsonb_array_elements(p_rows) with ordinality loop
    begin
      if nullif(trim(r->>'firm_name'), '') is null then
        v_skipped := v_skipped + 1;
        v_report := v_report || jsonb_build_object('row', i, 'status', 'skipped', 'reason', 'Missing firm name');
        continue;
      end if;

      v_email := nullif(lower(trim(r->>'email')), '');
      v_firm_email := nullif(lower(trim(r->>'firm_email')), '');
      if v_firm_email is not null and v_firm_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then v_firm_email := null; end if;
      v_domain := growth.domain_of(r->>'website');
      if v_domain is null and v_firm_email is not null and not growth.is_free_mail_domain(growth.domain_of(v_firm_email)) then
        v_domain := growth.domain_of(v_firm_email);
      end if;
      if v_domain is null and v_email is not null and not growth.is_free_mail_domain(growth.domain_of(v_email)) then
        v_domain := growth.domain_of(v_email);
      end if;
      if growth.is_free_mail_domain(v_domain) then v_domain := null; end if;

      v_firm := null; v_contact := null; v_lead := null;
      if v_email is not null then
        select id, firm_id into v_contact, v_firm from growth.contacts where email = v_email;
      end if;
      if v_firm is null and v_domain is not null then
        select id into v_firm from growth.firms where domain = v_domain;
      end if;
      if v_firm is null then
        select id into v_firm from growth.firms
         where normalized_name = growth.normalize_firm_name(r->>'firm_name')
           and (country is null or nullif(upper(r->>'country'), '') is null or country = upper(r->>'country'))
         order by created_at limit 1;
      end if;

      if v_firm is null then
        insert into growth.firms (name, firm_type, website, domain, public_email, country, city, size_band, lawyer_count, practice_areas,
                                  research_source, researched_at, import_batch_id)
        values (trim(r->>'firm_name'),
                case when r->>'firm_type' in ('law_firm', 'chambers', 'legal_department', 'other') then r->>'firm_type' else 'law_firm' end,
                nullif(trim(r->>'website'), ''), v_domain, v_firm_email, nullif(upper(trim(r->>'country')), ''), nullif(trim(r->>'city'), ''),
                case when r->>'size_band' in ('solo', '2-5', '6-15', '16-50', '51-200', '200+') then r->>'size_band' end,
                case when (r->>'lawyer_count') ~ '^\d{1,6}$' then (r->>'lawyer_count')::int end,
                coalesce(array(select jsonb_array_elements_text(r->'practice_areas')), '{}'),
                coalesce(nullif(trim(r->>'research_source'), ''), 'Import' || coalesce(': ' || p_file_name, '')),
                current_date, v_batch)
        returning id into v_firm;
      else
        update growth.firms set
          website = coalesce(website, nullif(trim(r->>'website'), '')),
          domain = coalesce(domain, v_domain),
          public_email = coalesce(public_email, v_firm_email),
          country = coalesce(country, nullif(upper(trim(r->>'country')), '')),
          city = coalesce(city, nullif(trim(r->>'city'), '')),
          size_band = coalesce(size_band, case when r->>'size_band' in ('solo', '2-5', '6-15', '16-50', '51-200', '200+') then r->>'size_band' end)
        where id = v_firm;
      end if;

      if v_contact is null and (nullif(trim(r->>'contact_name'), '') is not null or v_email is not null) then
        insert into growth.contacts (firm_id, full_name, job_title, is_decision_maker, email, phone, linkedin_url, country, city, source, import_batch_id)
        values (v_firm, coalesce(nullif(trim(r->>'contact_name'), ''), v_email), nullif(trim(r->>'job_title'), ''),
                coalesce((r->>'is_decision_maker')::boolean, false), v_email, nullif(trim(r->>'phone'), ''),
                nullif(trim(r->>'linkedin_url'), ''), nullif(upper(trim(r->>'country')), ''), nullif(trim(r->>'city'), ''),
                'Import' || coalesce(': ' || p_file_name, ''), v_batch)
        returning id into v_contact;
      elsif v_contact is not null then
        update growth.contacts set
          firm_id = coalesce(firm_id, v_firm),
          job_title = coalesce(job_title, nullif(trim(r->>'job_title'), '')),
          phone = coalesce(phone, nullif(trim(r->>'phone'), '')),
          linkedin_url = coalesce(linkedin_url, nullif(trim(r->>'linkedin_url'), ''))
        where id = v_contact;
      end if;

      select id into v_lead from growth.leads
       where firm_id = v_firm and stage not in ('customer', 'lost', 'disqualified') limit 1;

      if v_lead is not null then
        update growth.leads set primary_contact_id = coalesce(primary_contact_id, v_contact) where id = v_lead;
        insert into growth.activities (lead_id, firm_id, contact_id, type, body, meta, actor_id)
        values (v_lead, v_firm, v_contact, 'imported',
                coalesce(nullif(trim(r->>'notes'), ''), 'Matched an existing open lead during import'),
                jsonb_build_object('batch', v_batch, 'row', i, 'merged', true), auth.uid());
        v_merged := v_merged + 1;
        v_status := 'merged';
      else
        v_stage := case when r->>'stage' in ('new', 'researched', 'qualified', 'contacted', 'engaged', 'demo_booked',
                                             'trial', 'negotiation', 'customer', 'lost', 'disqualified') then r->>'stage' else 'new' end;
        v_source := case when r->>'source' in ('website', 'signup', 'referral', 'linkedin', 'instagram', 'facebook', 'cold_email',
                                               'inbound_email', 'whatsapp', 'phone', 'event', 'import', 'other') then r->>'source' else 'import' end;
        v_interest := case when r->>'interest_level' in ('none', 'aware', 'replied', 'meeting_requested', 'demo_or_trial')
                           then r->>'interest_level' else 'none' end;
        insert into growth.leads (firm_id, primary_contact_id, stage, lost_reason, owner_id, source, source_detail,
                                  pain_points, interest_level, tags, research_notes, import_batch_id)
        values (v_firm, v_contact, v_stage, case when v_stage = 'lost' then 'other' end, coalesce(p_owner, auth.uid()),
                v_source, nullif(trim(r->>'source_detail'), ''),
                coalesce(array(select jsonb_array_elements_text(r->'pain_points')), '{}'), v_interest,
                coalesce(array(select jsonb_array_elements_text(r->'tags')), '{}'), nullif(trim(r->>'notes'), ''), v_batch)
        returning id into v_lead;
        v_created := v_created + 1;
        v_status := 'created';
      end if;

      v_report := v_report || jsonb_build_object('row', i, 'status', v_status, 'lead_id', v_lead);
    exception when others then
      v_skipped := v_skipped + 1;
      v_report := v_report || jsonb_build_object('row', i, 'status', 'skipped', 'reason', sqlerrm);
    end;
  end loop;

  update growth.import_batches
     set created_count = v_created, merged_count = v_merged, skipped_count = v_skipped, report = v_report
   where id = v_batch;

  return jsonb_build_object('batch_id', v_batch, 'created', v_created, 'merged', v_merged, 'skipped', v_skipped, 'report', v_report);
end;
$$;

revoke all on function growth.import_leads(jsonb, text, uuid) from public, anon;
grant execute on function growth.import_leads(jsonb, text, uuid) to authenticated;

-- Undo removes only what the import CREATED (merges into existing records
-- are kept, since they may have been edited since).
create or replace function growth.undo_import(p_batch uuid)
returns jsonb
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  b growth.import_batches;
  n_leads int;
  n_contacts int;
  n_firms int;
begin
  select * into b from growth.import_batches where id = p_batch;
  if b.id is null then raise exception 'Import not found'; end if;
  if not (growth.can_admin() or (growth.has_access() and b.created_by = auth.uid())) then
    raise exception 'Only the person who ran the import or an administrator can undo it' using errcode = '42501';
  end if;
  if b.undone_at is not null then raise exception 'This import was already undone'; end if;

  delete from growth.leads where import_batch_id = p_batch;
  get diagnostics n_leads = row_count;
  delete from growth.contacts c where c.import_batch_id = p_batch
     and not exists (select 1 from growth.leads l where l.primary_contact_id = c.id);
  get diagnostics n_contacts = row_count;
  delete from growth.firms f where f.import_batch_id = p_batch
     and not exists (select 1 from growth.leads l where l.firm_id = f.id)
     and not exists (select 1 from growth.contacts c where c.firm_id = f.id);
  get diagnostics n_firms = row_count;

  update growth.import_batches set undone_at = now() where id = p_batch;
  return jsonb_build_object('leads', n_leads, 'contacts', n_contacts, 'firms', n_firms);
end;
$$;

revoke all on function growth.undo_import(uuid) from public, anon;
grant execute on function growth.undo_import(uuid) to authenticated;

-- ── Signups not yet linked to a lead ────────────────────────────────────────
create or replace function growth.unlinked_signups(p_limit int default 50)
returns table (
  organization_id uuid,
  name text,
  website text,
  created_at timestamptz,
  subscription_status text,
  plan_name text,
  trial_ends_at timestamptz,
  member_count bigint,
  suggested_firm_id uuid
)
language sql
stable
security definer
set search_path = growth, public
as $$
  select o.id, o.name, o.website, o.created_at, s.status::text, p.name, s.trial_ends_at,
         (select count(*) from public.memberships m where m.organization_id = o.id and m.status = 'active'),
         (select f.id from growth.firms f
           where f.organization_id is null
             and (f.normalized_name = growth.normalize_firm_name(o.name)
                  or (f.domain is not null and f.domain = growth.domain_of(o.website)))
           limit 1)
    from public.organizations o
    left join public.subscriptions s on s.organization_id = o.id
    left join public.plans p on p.id = s.plan_id
   where growth.has_access()
     and o.deleted_at is null
     and coalesce(o.organization_type, 'customer') = 'customer'
     and not exists (select 1 from growth.leads l where l.organization_id = o.id)
     and not exists (select 1 from growth.firms f where f.organization_id = o.id)
   order by o.created_at desc
   limit least(greatest(p_limit, 1), 200);
$$;

revoke all on function growth.unlinked_signups(int) from public, anon;
grant execute on function growth.unlinked_signups(int) to authenticated;

-- ── Overview: every KPI from real rows ──────────────────────────────────────
-- "Reached" counts use the stage history (activities), so a lead that moved
-- through Demo Booked in the period counts even if it has moved on since.
create or replace function growth.overview(
  p_from timestamptz,
  p_to timestamptz,
  p_owner uuid default null,
  p_source text default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = growth, public
as $$
declare
  v_tz constant text := 'Africa/Lagos';
  v_result jsonb;
  v_weekly boolean := (p_to - p_from) <= interval '120 days';
begin
  if not growth.has_access() then raise exception 'Not allowed' using errcode = '42501'; end if;

  with l as (
    select * from growth.leads
     where (p_owner is null or owner_id = p_owner)
       and (p_source is null or source = p_source)
  ),
  reached as (
    -- stage a lead entered, and when (creation counts as entering its first stage)
    select a.lead_id, coalesce(a.meta->>'to', a.meta->>'stage') as stage, a.occurred_at
      from growth.activities a join l on l.id = a.lead_id
     where a.type in ('stage_change', 'created', 'imported')
       and coalesce(a.meta->>'to', a.meta->>'stage') is not null
       and a.occurred_at >= p_from and a.occurred_at < p_to
  ),
  linked as (
    select l.id, s.status::text as sub_status
      from l join public.subscriptions s on s.organization_id = l.organization_id
  ),
  open_l as (
    select l.*, coalesce(l.estimated_mrr,
             (select pp.price_monthly from public.plan_prices pp where pp.plan_id = l.expected_plan_id and pp.currency = 'NGN')) as value
      from l where l.stage not in ('customer', 'lost', 'disqualified')
  ),
  fu as (
    select f.* from growth.followups f join l on l.id = f.lead_id where f.status = 'pending'
  )
  select jsonb_build_object(
    'total_prospects', (select count(*) from l),
    'open_leads', (select count(*) from open_l),
    'new_leads', (select count(*) from l where created_at >= p_from and created_at < p_to),
    'reached', (select coalesce(jsonb_object_agg(stage, n), '{}'::jsonb)
                  from (select stage, count(distinct lead_id) n from reached group by stage) x),
    'by_stage', (select coalesce(jsonb_object_agg(stage, n), '{}'::jsonb)
                   from (select stage, count(*) n from l group by stage) x),
    'closed_won', (select count(*) from l where stage = 'customer' and closed_at >= p_from and closed_at < p_to),
    'closed_lost', (select count(*) from l where stage in ('lost', 'disqualified') and closed_at >= p_from and closed_at < p_to),
    'active_trials', (select count(*) from linked where sub_status = 'trialing'),
    'paying_customers', (select count(*) from linked where sub_status = 'active'),
    'linked_signups', (select count(*) from linked),
    'pipeline_value', (select coalesce(sum(value), 0) from open_l),
    'pipeline_unvalued', (select count(*) from open_l where value is null),
    'followups_overdue', (select count(*) from fu where due_at < now()),
    'followups_due_today', (select count(*) from fu where due_at >= now()
                              and (due_at at time zone v_tz)::date = (now() at time zone v_tz)::date),
    'followups_next_7_days', (select count(*) from fu where due_at >= now() and due_at < now() + interval '7 days'),
    'avg_score_open', (select round(avg(score)) from open_l),
    'lost_reasons', (select coalesce(jsonb_object_agg(lost_reason, n), '{}'::jsonb)
                       from (select lost_reason, count(*) n from l where stage = 'lost' and lost_reason is not null
                               and closed_at >= p_from and closed_at < p_to group by lost_reason) x),
    'trend_bucket', case when v_weekly then 'week' else 'month' end,
    'trend', (select coalesce(jsonb_agg(jsonb_build_object('bucket', b, 'new', n_new, 'won', n_won) order by b), '[]'::jsonb)
                from (
                  select gs::date as b,
                         (select count(*) from l where date_trunc(case when v_weekly then 'week' else 'month' end, created_at at time zone v_tz) = gs) n_new,
                         (select count(*) from l where stage = 'customer' and date_trunc(case when v_weekly then 'week' else 'month' end, closed_at at time zone v_tz) = gs) n_won
                    from generate_series(
                      date_trunc(case when v_weekly then 'week' else 'month' end, p_from at time zone v_tz),
                      date_trunc(case when v_weekly then 'week' else 'month' end, (p_to - interval '1 second') at time zone v_tz),
                      case when v_weekly then interval '1 week' else interval '1 month' end) gs
                ) t),
    'by_source', (select coalesce(jsonb_agg(jsonb_build_object(
                     'source', source, 'leads', n, 'qualified', q, 'customers', w, 'lost', lo) order by n desc), '[]'::jsonb)
                    from (
                      select source, count(*) n,
                             count(*) filter (where stage in ('qualified', 'contacted', 'engaged', 'demo_booked', 'trial', 'negotiation', 'customer')) q,
                             count(*) filter (where stage = 'customer') w,
                             count(*) filter (where stage in ('lost', 'disqualified')) lo
                        from l where created_at >= p_from and created_at < p_to group by source
                    ) x),
    'recent_activity', (select coalesce(jsonb_agg(row_to_json(x)::jsonb order by x.occurred_at desc), '[]'::jsonb)
                          from (
                            select a.id, a.type, a.body, a.meta, a.occurred_at, a.lead_id,
                                   f.name as firm_name, p.full_name as actor_name
                              from growth.activities a
                              left join growth.leads ld on ld.id = a.lead_id
                              left join growth.firms f on f.id = coalesce(a.firm_id, ld.firm_id)
                              left join public.profiles p on p.id = a.actor_id
                             where (a.lead_id is null and p_owner is null and p_source is null)
                                or a.lead_id in (select id from l)
                             order by a.occurred_at desc limit 12
                          ) x)
  ) into v_result;

  return v_result;
end;
$$;

revoke all on function growth.overview(timestamptz, timestamptz, uuid, text) from public, anon;
grant execute on function growth.overview(timestamptz, timestamptz, uuid, text) to authenticated;

notify pgrst, 'reload schema';
