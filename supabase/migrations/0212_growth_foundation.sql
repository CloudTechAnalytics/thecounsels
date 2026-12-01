-- ============================================================================
-- Migration 0212 — Counsel Growth AI, Phase 1: the `growth` schema.
--
-- CloudTech's INTERNAL sales CRM for selling The Counsel (firms, contacts,
-- leads, pipeline, activities, follow-ups, consent). It is NOT a firm feature:
-- only platform admins (CloudTech staff) can read or write anything here, and
-- nothing in this schema references or changes firm workspace data except a
-- nullable link from a lead/firm to the public.organizations row a prospect
-- signed up as (read-only use; we never write to public tables from here).
--
-- Exposure: the schema must be listed under Data API -> Exposed schemas in
-- each Supabase project's dashboard (and in supabase/config.toml for local).
-- Until it is, the tables exist but the browser cannot reach them.
--
-- Access helpers are granted to `authenticated` on purpose — RLS policies run
-- as the caller, so a revoked helper would break every query (see 0193).
-- ============================================================================

create schema if not exists growth;
revoke all on schema growth from public;
revoke all on schema growth from anon;
grant usage on schema growth to authenticated, service_role;

-- ── Access helpers ──────────────────────────────────────────────────────────
-- Anyone with platform access (CloudTech staff) can use Growth.
create or replace function growth.has_access()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.is_platform_admin();
$$;

-- Settings, deletions and suppression removals: platform owner / administrator.
-- A platform admin with no role is shown as "Administrator" in the console,
-- so a null role counts as admin here too.
create or replace function growth.can_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select p.is_platform_admin and coalesce(p.platform_role, 'admin') in ('owner', 'admin')
       from public.profiles p where p.id = auth.uid()),
    false);
$$;

revoke all on function growth.has_access() from public, anon;
revoke all on function growth.can_admin() from public, anon;
grant execute on function growth.has_access() to authenticated, service_role;
grant execute on function growth.can_admin() to authenticated, service_role;

-- Firm-name normaliser used for duplicate detection ("Babalakin & Co." ==
-- "BABALAKIN AND CO" == "Babalakin & Co Legal Practitioners").
create or replace function growth.normalize_firm_name(p_name text)
returns text
language sql
immutable
as $$
  select nullif(trim(regexp_replace(
    regexp_replace(
      regexp_replace(lower(coalesce(p_name, '')), '&', ' and ', 'g'),
      '\m(and co|and company|co|llp|ltd|limited|plc|law firm|law office|law offices|legal practitioners|solicitors|attorneys|barristers|chambers|partners|associates|advocates|legal|law|the|and)\M', ' ', 'g'),
    '[^a-z0-9]+', ' ', 'g')), '');
$$;

-- Hostname from a URL or e-mail address, without "www.".
create or replace function growth.domain_of(p_value text)
returns text
language sql
immutable
as $$
  select nullif(regexp_replace(
    regexp_replace(
      regexp_replace(lower(trim(coalesce(p_value, ''))), '^.*@', ''),
      '^[a-z]+://', ''),
    '^www\.|[/?#:].*$', '', 'g'), '');
$$;

-- Public webmail domains never identify a firm.
create or replace function growth.is_free_mail_domain(p_domain text)
returns boolean
language sql
immutable
as $$
  select coalesce(p_domain, '') in (
    'gmail.com', 'googlemail.com', 'yahoo.com', 'yahoo.co.uk', 'ymail.com', 'rocketmail.com',
    'outlook.com', 'hotmail.com', 'hotmail.co.uk', 'live.com', 'msn.com', 'icloud.com', 'me.com',
    'aol.com', 'proton.me', 'protonmail.com', 'zoho.com', 'gmx.com', 'mail.com', 'yandex.com');
$$;

create or replace function growth.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- ── Settings (singleton) ────────────────────────────────────────────────────
create table growth.settings (
  id boolean primary key default true check (id),
  scoring jsonb not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id) on delete set null
);

insert into growth.settings (scoring) values (jsonb_build_object(
  'version', 1,
  'weights', jsonb_build_object(
    'firm_fit', 20, 'size_fit', 15, 'pain', 20,
    'decision_maker', 15, 'verified_contact', 10, 'interest', 20),
  -- Africa-wide by default; edit in Growth Settings.
  'target_countries', jsonb_build_array(
    'NG', 'GH', 'KE', 'ZA', 'UG', 'TZ', 'RW', 'ZM', 'ZW', 'BW', 'NA', 'MW', 'ET', 'EG', 'MA',
    'CM', 'SN', 'CI', 'SL', 'LR', 'GM', 'MU', 'MZ', 'AO', 'TN', 'DZ', 'CD', 'BJ', 'TG', 'BF'),
  'ideal_sizes', jsonb_build_array('2-5', '6-15', '16-50'),
  'partial_sizes', jsonb_build_array('solo', '51-200', '200+')
));

-- ── Import batches (so an import can be undone) ─────────────────────────────
create table growth.import_batches (
  id uuid primary key default gen_random_uuid(),
  file_name text,
  row_count int not null default 0,
  created_count int not null default 0,
  merged_count int not null default 0,
  skipped_count int not null default 0,
  report jsonb not null default '[]'::jsonb,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  undone_at timestamptz
);

-- ── Firms (companies & law firms being researched / sold to) ────────────────
create table growth.firms (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 200),
  normalized_name text generated always as (growth.normalize_firm_name(name)) stored,
  firm_type text not null default 'law_firm'
    check (firm_type in ('law_firm', 'chambers', 'legal_department', 'other')),
  website text,
  domain text,
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  city text,
  address text,
  size_band text check (size_band is null or size_band in ('solo', '2-5', '6-15', '16-50', '51-200', '200+')),
  lawyer_count int check (lawyer_count is null or lawyer_count >= 0),
  lawyer_count_verified boolean not null default false,
  practice_areas text[] not null default '{}',
  public_email text,
  public_phone text,
  linkedin_url text,
  research_source text,
  researched_at date,
  research_confidence text check (research_confidence is null or research_confidence in ('low', 'medium', 'high')),
  notes text,
  organization_id uuid references public.organizations(id) on delete set null,
  import_batch_id uuid references growth.import_batches(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create unique index firms_domain_key on growth.firms (domain) where domain is not null;
create index firms_normalized_name_idx on growth.firms (normalized_name);
create index firms_country_idx on growth.firms (country);
create index firms_organization_idx on growth.firms (organization_id) where organization_id is not null;

create or replace function growth.firms_before_write()
returns trigger
language plpgsql
as $$
begin
  new.name := trim(new.name);
  new.website := nullif(trim(new.website), '');
  new.public_email := nullif(lower(trim(new.public_email)), '');
  -- Domain comes from the website first, else the firm's own public e-mail
  -- (never a webmail address).
  if new.domain is null or (tg_op = 'UPDATE' and new.website is distinct from old.website) then
    new.domain := growth.domain_of(new.website);
    if new.domain is null and new.public_email is not null
       and not growth.is_free_mail_domain(growth.domain_of(new.public_email)) then
      new.domain := growth.domain_of(new.public_email);
    end if;
  else
    new.domain := growth.domain_of(new.domain);
  end if;
  if growth.is_free_mail_domain(new.domain) then new.domain := null; end if;
  new.country := nullif(upper(trim(new.country)), '');
  new.updated_at := now();
  return new;
end;
$$;

create trigger firms_before_write before insert or update on growth.firms
  for each row execute function growth.firms_before_write();

-- ── Contacts (people at firms) ──────────────────────────────────────────────
create table growth.contacts (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid references growth.firms(id) on delete set null,
  full_name text not null check (length(trim(full_name)) between 1 and 200),
  job_title text,
  is_decision_maker boolean not null default false,
  email text check (email is null or email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  email_verified boolean not null default false,
  phone text,
  phone_verified boolean not null default false,
  linkedin_url text,
  country text check (country is null or country ~ '^[A-Z]{2}$'),
  city text,
  source text,
  notes text,
  import_batch_id uuid references growth.import_batches(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create unique index contacts_email_key on growth.contacts (email) where email is not null;
create index contacts_firm_idx on growth.contacts (firm_id);
create index contacts_phone_idx on growth.contacts (phone) where phone is not null;

create or replace function growth.contacts_before_write()
returns trigger
language plpgsql
as $$
begin
  new.full_name := trim(new.full_name);
  new.email := nullif(lower(trim(new.email)), '');
  -- Keep "+" and digits only, so the same number always matches.
  new.phone := nullif(regexp_replace(coalesce(new.phone, ''), '[^0-9+]', '', 'g'), '');
  new.country := nullif(upper(trim(new.country)), '');
  if tg_op = 'UPDATE' then
    -- A changed address is unverified unless the same update verifies it.
    if new.email is distinct from old.email and new.email_verified is not distinct from old.email_verified then
      new.email_verified := false;
    end if;
    if new.phone is distinct from old.phone and new.phone_verified is not distinct from old.phone_verified then
      new.phone_verified := false;
    end if;
  end if;
  if new.email is null then new.email_verified := false; end if;
  if new.phone is null then new.phone_verified := false; end if;
  new.updated_at := now();
  return new;
end;
$$;

create trigger contacts_before_write before insert or update on growth.contacts
  for each row execute function growth.contacts_before_write();

-- ── Leads (one sales opportunity per firm) ──────────────────────────────────
create table growth.leads (
  id uuid primary key default gen_random_uuid(),
  firm_id uuid not null references growth.firms(id) on delete cascade,
  primary_contact_id uuid references growth.contacts(id) on delete set null,
  stage text not null default 'new' check (stage in (
    'new', 'researched', 'qualified', 'contacted', 'engaged',
    'demo_booked', 'trial', 'negotiation', 'customer', 'lost', 'disqualified')),
  stage_changed_at timestamptz not null default now(),
  closed_at timestamptz,
  lost_reason text check (lost_reason is null or lost_reason in (
    'no_response', 'no_budget', 'chose_competitor', 'not_a_fit', 'timing', 'unreachable', 'other')),
  lost_note text,
  owner_id uuid references public.profiles(id) on delete set null,
  source text not null default 'other' check (source in (
    'website', 'signup', 'referral', 'linkedin', 'instagram', 'facebook', 'cold_email',
    'inbound_email', 'whatsapp', 'phone', 'event', 'import', 'other')),
  source_detail text,
  pain_points text[] not null default '{}',
  interest_level text not null default 'none' check (interest_level in (
    'none', 'aware', 'replied', 'meeting_requested', 'demo_or_trial')),
  expected_plan_id uuid references public.plans(id) on delete set null,
  expected_seats int check (expected_seats is null or expected_seats > 0),
  -- Manual override; otherwise the pipeline value uses the expected plan's
  -- list price. Always shown as an ESTIMATE.
  estimated_mrr numeric(14, 2) check (estimated_mrr is null or estimated_mrr >= 0),
  score int not null default 0 check (score between 0 and 100),
  score_breakdown jsonb not null default '[]'::jsonb,
  score_version int not null default 1,
  score_updated_at timestamptz,
  tags text[] not null default '{}',
  research_notes text,
  last_interaction_at timestamptz,
  next_followup_at timestamptz,
  organization_id uuid references public.organizations(id) on delete set null,
  import_batch_id uuid references growth.import_batches(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint leads_lost_needs_reason check (stage <> 'lost' or lost_reason is not null)
);

-- One OPEN opportunity per firm (closed ones are history).
create unique index leads_one_open_per_firm on growth.leads (firm_id)
  where stage not in ('customer', 'lost', 'disqualified');
create index leads_stage_idx on growth.leads (stage);
create index leads_owner_idx on growth.leads (owner_id);
create index leads_source_idx on growth.leads (source);
create index leads_created_idx on growth.leads (created_at desc);
create index leads_next_followup_idx on growth.leads (next_followup_at) where next_followup_at is not null;
create index leads_organization_idx on growth.leads (organization_id) where organization_id is not null;
create index leads_contact_idx on growth.leads (primary_contact_id);
create index leads_tags_idx on growth.leads using gin (tags);

-- ── Activities (append-only history) ────────────────────────────────────────
create table growth.activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references growth.leads(id) on delete cascade,
  firm_id uuid references growth.firms(id) on delete cascade,
  contact_id uuid references growth.contacts(id) on delete set null,
  type text not null check (type in (
    -- logged by people
    'note', 'call', 'email', 'linkedin', 'whatsapp', 'meeting', 'other',
    -- written by the system (triggers / RPCs) only
    'created', 'stage_change', 'assignment', 'linked_signup', 'followup_done',
    'imported', 'do_not_contact', 'consent')),
  direction text check (direction is null or direction in ('outbound', 'inbound')),
  body text check (body is null or length(body) <= 10000),
  meta jsonb not null default '{}'::jsonb,
  actor_id uuid references public.profiles(id) on delete set null default auth.uid(),
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (lead_id is not null or firm_id is not null or contact_id is not null)
);

create index activities_lead_idx on growth.activities (lead_id, occurred_at desc);
create index activities_firm_idx on growth.activities (firm_id, occurred_at desc);
create index activities_occurred_idx on growth.activities (occurred_at desc);

-- ── Follow-ups ──────────────────────────────────────────────────────────────
create table growth.followups (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references growth.leads(id) on delete cascade,
  contact_id uuid references growth.contacts(id) on delete set null,
  title text not null check (length(trim(title)) between 1 and 300),
  channel text not null default 'email' check (channel in ('email', 'phone', 'whatsapp', 'linkedin', 'meeting', 'other')),
  due_at timestamptz not null,
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  owner_id uuid references public.profiles(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'done', 'skipped', 'cancelled')),
  outcome text,
  notes text,
  template_key text,
  completed_at timestamptz,
  completed_by uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index followups_lead_idx on growth.followups (lead_id);
create index followups_pending_idx on growth.followups (due_at) where status = 'pending';
create index followups_owner_idx on growth.followups (owner_id, status);

create trigger followups_touch before update on growth.followups
  for each row execute function growth.touch_updated_at();

-- ── Consent & suppression ───────────────────────────────────────────────────
create table growth.contact_consents (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null references growth.contacts(id) on delete cascade,
  channel text not null check (channel in ('email', 'phone', 'whatsapp', 'linkedin', 'sms', 'any')),
  basis text not null check (basis in ('consent', 'legitimate_interest', 'existing_relationship')),
  status text not null default 'granted' check (status in ('granted', 'withdrawn')),
  source text,
  evidence text,
  captured_at timestamptz not null default now(),
  captured_by uuid references public.profiles(id) on delete set null default auth.uid()
);

create index contact_consents_contact_idx on growth.contact_consents (contact_id, captured_at desc);

-- Survives deletion of the contact/lead: once someone asks not to be
-- contacted, re-importing them later must not make them contactable again.
create table growth.suppressions (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('email', 'phone', 'domain')),
  value text not null check (length(value) between 3 and 320),
  reason text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  unique (kind, value)
);

create or replace function growth.suppressions_before_write()
returns trigger
language plpgsql
as $$
begin
  new.value := case new.kind
    when 'email' then lower(trim(new.value))
    when 'phone' then regexp_replace(new.value, '[^0-9+]', '', 'g')
    else growth.domain_of(new.value) end;
  return new;
end;
$$;

create trigger suppressions_before_write before insert or update on growth.suppressions
  for each row execute function growth.suppressions_before_write();

-- ── Row Level Security ──────────────────────────────────────────────────────
alter table growth.settings enable row level security;
alter table growth.import_batches enable row level security;
alter table growth.firms enable row level security;
alter table growth.contacts enable row level security;
alter table growth.leads enable row level security;
alter table growth.activities enable row level security;
alter table growth.followups enable row level security;
alter table growth.contact_consents enable row level security;
alter table growth.suppressions enable row level security;

create policy settings_select on growth.settings for select to authenticated using (growth.has_access());
create policy settings_update on growth.settings for update to authenticated using (growth.can_admin()) with check (growth.can_admin());

create policy import_batches_select on growth.import_batches for select to authenticated using (growth.has_access());

create policy firms_select on growth.firms for select to authenticated using (growth.has_access());
create policy firms_insert on growth.firms for insert to authenticated with check (growth.has_access());
create policy firms_update on growth.firms for update to authenticated using (growth.has_access()) with check (growth.has_access());
create policy firms_delete on growth.firms for delete to authenticated using (growth.can_admin());

create policy contacts_select on growth.contacts for select to authenticated using (growth.has_access());
create policy contacts_insert on growth.contacts for insert to authenticated with check (growth.has_access());
create policy contacts_update on growth.contacts for update to authenticated using (growth.has_access()) with check (growth.has_access());
create policy contacts_delete on growth.contacts for delete to authenticated using (growth.can_admin());

create policy leads_select on growth.leads for select to authenticated using (growth.has_access());
create policy leads_insert on growth.leads for insert to authenticated with check (growth.has_access());
create policy leads_update on growth.leads for update to authenticated using (growth.has_access()) with check (growth.has_access());
create policy leads_delete on growth.leads for delete to authenticated using (growth.can_admin());

-- Append-only: people may only log their own interactions; system rows come
-- from security-definer triggers. No update / delete policy at all.
create policy activities_select on growth.activities for select to authenticated using (growth.has_access());
create policy activities_insert on growth.activities for insert to authenticated with check (
  growth.has_access()
  and actor_id = auth.uid()
  and type in ('note', 'call', 'email', 'linkedin', 'whatsapp', 'meeting', 'other'));

create policy followups_select on growth.followups for select to authenticated using (growth.has_access());
create policy followups_insert on growth.followups for insert to authenticated with check (growth.has_access());
create policy followups_update on growth.followups for update to authenticated using (growth.has_access()) with check (growth.has_access());
create policy followups_delete on growth.followups for delete to authenticated using (growth.has_access());

create policy contact_consents_select on growth.contact_consents for select to authenticated using (growth.has_access());
create policy contact_consents_insert on growth.contact_consents for insert to authenticated with check (growth.has_access() and captured_by = auth.uid());

create policy suppressions_select on growth.suppressions for select to authenticated using (growth.has_access());
create policy suppressions_insert on growth.suppressions for insert to authenticated with check (growth.has_access());
create policy suppressions_delete on growth.suppressions for delete to authenticated using (growth.can_admin());

-- Table privileges (RLS above is the real gate). anon gets nothing.
grant select, insert, update, delete on all tables in schema growth to authenticated;
grant all on all tables in schema growth to service_role;
revoke all on all tables in schema growth from anon;
alter default privileges in schema growth grant select, insert, update, delete on tables to authenticated;
alter default privileges in schema growth grant all on tables to service_role;
alter default privileges in schema growth revoke all on tables from anon;
alter default privileges in schema growth revoke execute on functions from public, anon;
