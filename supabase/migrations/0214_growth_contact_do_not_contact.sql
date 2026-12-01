-- ============================================================================
-- Migration 0214 — Counsel Growth AI: do-not-contact lives on the contact.
--
-- Found in browser testing: a contact with no email or phone (e.g. someone
-- reached only on LinkedIn) could be marked do-not-contact, but nothing went
-- on the suppression list, so the UI could not show it. Now:
--   * contacts.do_not_contact_at / do_not_contact_reason is the flag;
--   * the suppression list still records their email/phone (and survives
--     deletion, so re-imports stay blocked);
--   * set_do_not_contact no longer writes a "withdrawn consent" row — consent
--     records are for consent actually captured; lifting a do-not-contact
--     (admin only) therefore really makes them contactable again.
-- ============================================================================

alter table growth.contacts
  add column if not exists do_not_contact_at timestamptz,
  add column if not exists do_not_contact_reason text;

-- Backfill from what 0213 recorded.
update growth.contacts c
   set do_not_contact_at = coalesce(c.do_not_contact_at, x.captured_at)
  from (select contact_id, max(captured_at) as captured_at
          from growth.contact_consents
         where source = 'do_not_contact' and status = 'withdrawn'
         group by contact_id) x
 where x.contact_id = c.id;
delete from growth.contact_consents where source = 'do_not_contact' and status = 'withdrawn';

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
  if c.id is null or c.do_not_contact_at is not null then return false; end if;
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
  update growth.contacts
     set do_not_contact_at = coalesce(do_not_contact_at, now()),
         do_not_contact_reason = coalesce(nullif(trim(p_reason), ''), do_not_contact_reason)
   where id = p_contact;
  if c.email is not null then
    insert into growth.suppressions (kind, value, reason) values ('email', c.email, coalesce(p_reason, 'Do not contact'))
    on conflict (kind, value) do nothing;
  end if;
  if c.phone is not null then
    insert into growth.suppressions (kind, value, reason) values ('phone', c.phone, coalesce(p_reason, 'Do not contact'))
    on conflict (kind, value) do nothing;
  end if;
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
  update growth.contacts set do_not_contact_at = null, do_not_contact_reason = null where id = p_contact;
  delete from growth.suppressions
   where (kind = 'email' and value = c.email) or (kind = 'phone' and value = c.phone);
  insert into growth.activities (firm_id, contact_id, type, body, meta, actor_id)
  values (c.firm_id, p_contact, 'consent', 'Do-not-contact lifted by an administrator.',
          jsonb_build_object('action', 'do_not_contact_lifted'), auth.uid());
end;
$$;

-- Re-importing someone whose email or phone is suppressed keeps them blocked.
create or replace function growth.contacts_flag_suppressed()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if new.do_not_contact_at is null and exists (
    select 1 from growth.suppressions s
     where (s.kind = 'email' and s.value = new.email)
        or (s.kind = 'phone' and s.value = new.phone)
        or (s.kind = 'domain' and s.value = growth.domain_of(new.email))) then
    new.do_not_contact_at := now();
    new.do_not_contact_reason := coalesce(new.do_not_contact_reason, 'On the do-not-contact list');
  end if;
  return new;
end;
$$;

drop trigger if exists contacts_flag_suppressed on growth.contacts;
create trigger contacts_flag_suppressed before insert or update of email, phone on growth.contacts
  for each row execute function growth.contacts_flag_suppressed();

notify pgrst, 'reload schema';
