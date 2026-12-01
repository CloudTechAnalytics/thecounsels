-- ============================================================================
-- Migration 0215 — Counsel Growth AI: follow-up emails that send themselves.
--
--  * A follow-up can carry its own email (to / subject / body) and an
--    auto_send flag. When it falls due, the growth-send-due Edge Function
--    (called every 5 minutes by pg_cron) sends it through Resend, marks the
--    follow-up done and records the email on the lead's history.
--  * Master switch + sender + reply-to + daily cap live in
--    growth.settings.outreach. The switch ships OFF.
--  * Every send re-checks do-not-contact (contact flag + suppression list,
--    including the address's domain) at the moment of sending.
--  * Rows are claimed with FOR UPDATE SKIP LOCKED, so overlapping runs can
--    never send the same email twice; at most 3 attempts per follow-up.
--  * claim / mark functions are service-role only (not callable from the app).
-- ============================================================================

alter table growth.followups
  add column if not exists auto_send boolean not null default false,
  add column if not exists email_to text,
  add column if not exists email_subject text,
  add column if not exists email_body text,
  add column if not exists sent_at timestamptz,
  add column if not exists send_error text,
  add column if not exists send_attempts int not null default 0,
  add column if not exists claimed_at timestamptz;

alter table growth.followups drop constraint if exists followups_auto_send_complete;
alter table growth.followups add constraint followups_auto_send_complete check (
  not auto_send
  or (channel = 'email'
      and email_to ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
      and length(trim(coalesce(email_subject, ''))) between 1 and 200
      and length(trim(coalesce(email_body, ''))) between 1 and 10000));

create index if not exists followups_auto_due_idx on growth.followups (due_at)
  where auto_send and status = 'pending' and sent_at is null;

alter table growth.settings
  add column if not exists outreach jsonb not null default jsonb_build_object(
    'auto_send_enabled', false,
    'from', 'John Adeleke, The Counsel <john@thecounsels.org>',
    'reply_to', 'cloudtechanalytics.consultant@gmail.com',
    'daily_cap', 50);

-- Normalise the address on write.
create or replace function growth.followups_email_clean()
returns trigger
language plpgsql
as $$
begin
  new.email_to := nullif(lower(trim(new.email_to)), '');
  -- Editing a failed auto-send gives it fresh attempts.
  if tg_op = 'UPDATE' and new.auto_send and (new.email_to is distinct from old.email_to
       or new.email_subject is distinct from old.email_subject or new.email_body is distinct from old.email_body
       or new.due_at is distinct from old.due_at) and new.sent_at is null then
    new.send_attempts := 0;
    new.send_error := null;
    new.claimed_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists followups_email_clean on growth.followups;
create trigger followups_email_clean before insert or update on growth.followups
  for each row execute function growth.followups_email_clean();

-- ── Claim due emails (service role only) ────────────────────────────────────
create or replace function growth.claim_due_emails(p_limit int default 20)
returns table (
  id uuid,
  lead_id uuid,
  contact_id uuid,
  email_to text,
  email_subject text,
  email_body text,
  sender text,
  reply_to text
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
            coalesce(o->>'from', 'The Counsel <notifications@thecounsels.org>'), o->>'reply_to';
end;
$$;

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
         outcome = 'Sent automatically to ' || email_to
   where followups.id = p_id and sent_at is null
  returning * into f;
  if f.id is null then return; end if;
  insert into growth.activities (lead_id, contact_id, type, direction, body, meta, actor_id)
  values (f.lead_id, f.contact_id, 'email', 'outbound',
          'Subject: ' || f.email_subject || E'\n\n' || f.email_body,
          jsonb_build_object('followup_id', f.id, 'to', f.email_to, 'provider_id', p_provider_id, 'automatic', true), null);
end;
$$;

create or replace function growth.mark_email_failed(p_id uuid, p_error text)
returns void
language sql
security definer
set search_path = growth, public
as $$
  update growth.followups set send_error = left(p_error, 500), claimed_at = null where id = p_id;
$$;

revoke all on function growth.claim_due_emails(int) from public, anon, authenticated;
revoke all on function growth.mark_email_sent(uuid, text) from public, anon, authenticated;
revoke all on function growth.mark_email_failed(uuid, text) from public, anon, authenticated;
grant execute on function growth.claim_due_emails(int) to service_role;
grant execute on function growth.mark_email_sent(uuid, text) to service_role;
grant execute on function growth.mark_email_failed(uuid, text) to service_role;

-- ── Every 5 minutes: call the sender (same Vault pattern as 0159) ───────────
create or replace function growth.trigger_send_due()
returns void
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  base_url text;
  svc_key text;
begin
  -- Skip the HTTP call entirely when there is nothing to do.
  if not coalesce((select (outreach->>'auto_send_enabled')::boolean from growth.settings where id), false) then return; end if;
  if not exists (select 1 from growth.followups
                  where auto_send and status = 'pending' and sent_at is null and due_at <= now() and send_attempts < 3) then
    return;
  end if;
  select decrypted_secret into base_url from vault.decrypted_secrets where name = 'project_url' limit 1;
  select decrypted_secret into svc_key from vault.decrypted_secrets where name = 'service_role_key' limit 1;
  if base_url is null or svc_key is null then return; end if;
  perform net.http_post(
    url := base_url || '/functions/v1/growth-send-due',
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || svc_key),
    body := '{}'::jsonb
  );
end;
$$;

revoke all on function growth.trigger_send_due() from public, anon, authenticated;

do $$
begin
  perform cron.unschedule('growth-send-due') where exists (select 1 from cron.job where jobname = 'growth-send-due');
  perform cron.schedule('growth-send-due', '*/5 * * * *', 'select growth.trigger_send_due();');
end;
$$;

notify pgrst, 'reload schema';
