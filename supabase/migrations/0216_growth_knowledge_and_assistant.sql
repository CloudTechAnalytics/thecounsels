-- ============================================================================
-- Migration 0216 — Counsel Growth AI, Phase 2: knowledge base + assistant.
--
--  * growth.knowledge_documents — the ONLY source the sales assistant may
--    use. Draft / published / archived; only published documents are used.
--    Full-text search (Postgres tsvector) — no embeddings, no paid service.
--    Every edit of title/body/category keeps the previous version.
--  * growth.settings.ai — which provider answers (rule_based by default),
--    fallback, daily limit, and whether lead details may be sent to an AI.
--    API keys are NEVER stored here; they live in Edge Function secrets.
--  * growth.agent_runs — audit log of every assistant call (provider, model,
--    status, latency, sources used).
-- ============================================================================

-- array_to_string is only STABLE; tags never depend on settings, so this is safe.
create or replace function growth.tags_text(p text[])
returns text
language sql
immutable
as $$ select coalesce(array_to_string(p, ' '), '') $$;

create table growth.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 200),
  category text not null default 'faq' check (category in (
    'product_overview', 'features', 'plans_pricing', 'faq', 'onboarding', 'limitations',
    'sales_script', 'objection', 'template', 'demo', 'support', 'other')),
  -- For category 'template': which assistant task uses it (e.g. 'followup_no_response').
  template_key text,
  body text not null check (length(body) between 1 and 50000),
  status text not null default 'draft' check (status in ('draft', 'published', 'archived')),
  source text,
  tags text[] not null default '{}',
  version int not null default 1,
  owner_id uuid references public.profiles(id) on delete set null default auth.uid(),
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  published_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  search tsvector generated always as (
    setweight(to_tsvector('english', coalesce(title, '')), 'A') ||
    setweight(to_tsvector('english', growth.tags_text(tags)), 'B') ||
    setweight(to_tsvector('english', coalesce(body, '')), 'C')) stored
);

create index knowledge_search_idx on growth.knowledge_documents using gin (search);
create index knowledge_status_idx on growth.knowledge_documents (status, category);
create unique index knowledge_template_key on growth.knowledge_documents (template_key)
  where template_key is not null and status = 'published';

create table growth.knowledge_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references growth.knowledge_documents(id) on delete cascade,
  version int not null,
  title text not null,
  category text not null,
  body text not null,
  status text not null,
  edited_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (document_id, version)
);

create or replace function growth.knowledge_before_write()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  new.updated_at := now();
  new.updated_by := coalesce(auth.uid(), new.updated_by);
  if new.status = 'published' and (tg_op = 'INSERT' or old.status is distinct from 'published') then
    new.published_at := now();
  end if;
  if new.category <> 'template' then new.template_key := null; end if;
  if tg_op = 'UPDATE' and (new.title, new.body, new.category) is distinct from (old.title, old.body, old.category) then
    insert into growth.knowledge_versions (document_id, version, title, category, body, status, edited_by)
    values (old.id, old.version, old.title, old.category, old.body, old.status, old.updated_by)
    on conflict (document_id, version) do nothing;
    new.version := old.version + 1;
  end if;
  return new;
end;
$$;

create trigger knowledge_before_write before insert or update on growth.knowledge_documents
  for each row execute function growth.knowledge_before_write();

-- Search published documents (used by the assistant and the KB page).
create or replace function growth.search_knowledge(p_query text, p_limit int default 5, p_category text default null)
returns table (id uuid, title text, category text, template_key text, body text, snippet text, rank real)
language sql
stable
security definer
set search_path = growth, public
as $$
  with q as (
    select case when length(trim(coalesce(p_query, ''))) = 0 then null
                else websearch_to_tsquery('english', p_query) end as tsq,
           -- OR version of the query, so "how much is professional" still matches
           case when length(trim(coalesce(p_query, ''))) = 0 then null
                else nullif(array_to_string(array(
                       select lexeme from unnest(to_tsvector('english', p_query))), ' | '), '')::tsquery end as anyq
  )
  select d.id, d.title, d.category, d.template_key, d.body,
         ts_headline('english', d.body, coalesce(q.tsq, q.anyq),
                     'MaxFragments=2, MaxWords=40, MinWords=15, StartSel="", StopSel="", FragmentDelimiter=" … "') as snippet,
         greatest(ts_rank(d.search, q.tsq) * 2, ts_rank(d.search, q.anyq))::real as rank
    from growth.knowledge_documents d, q
   where growth.has_access()
     and d.status = 'published'
     and (p_category is null or d.category = p_category)
     and q.anyq is not null
     and (d.search @@ q.tsq or d.search @@ q.anyq)
   order by rank desc, d.updated_at desc
   limit least(greatest(p_limit, 1), 20);
$$;

revoke all on function growth.search_knowledge(text, int, text) from public, anon;
grant execute on function growth.search_knowledge(text, int, text) to authenticated, service_role;

-- ── Assistant audit log ─────────────────────────────────────────────────────
create table growth.agent_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null default auth.uid(),
  task text not null,
  lead_id uuid references growth.leads(id) on delete set null,
  provider text not null,
  model text,
  status text not null check (status in ('ok', 'fallback', 'no_answer', 'error')),
  input text,
  output text,
  sources uuid[] not null default '{}',
  latency_ms int,
  error text,
  created_at timestamptz not null default now()
);

create index agent_runs_created_idx on growth.agent_runs (created_at desc);

-- ── AI settings (no secrets) ────────────────────────────────────────────────
alter table growth.settings
  add column if not exists ai jsonb not null default jsonb_build_object(
    'provider', 'rule_based',          -- rule_based | groq | gemini | ollama
    'model', null,                     -- null = provider default
    'fallback', 'rule_based',
    'daily_limit', 200,                -- AI calls per day across the team
    'timeout_ms', 20000,
    'share_lead_details', false,       -- send firm name / pain points to the AI for drafts
    'ollama_url', null);               -- must be reachable from Supabase (not localhost)

-- ── RLS ─────────────────────────────────────────────────────────────────────
alter table growth.knowledge_documents enable row level security;
alter table growth.knowledge_versions enable row level security;
alter table growth.agent_runs enable row level security;

create policy knowledge_select on growth.knowledge_documents for select to authenticated using (growth.has_access());
create policy knowledge_insert on growth.knowledge_documents for insert to authenticated with check (growth.has_access());
create policy knowledge_update on growth.knowledge_documents for update to authenticated using (growth.has_access()) with check (growth.has_access());
create policy knowledge_delete on growth.knowledge_documents for delete to authenticated using (growth.can_admin());

create policy knowledge_versions_select on growth.knowledge_versions for select to authenticated using (growth.has_access());

-- Written by the Edge Function (service role); staff can read.
create policy agent_runs_select on growth.agent_runs for select to authenticated using (growth.has_access());

grant select, insert, update, delete on growth.knowledge_documents to authenticated;
grant select on growth.knowledge_versions, growth.agent_runs to authenticated;
revoke insert, update, delete on growth.knowledge_versions, growth.agent_runs from authenticated;
grant all on growth.knowledge_documents, growth.knowledge_versions, growth.agent_runs to service_role;
revoke all on growth.knowledge_documents, growth.knowledge_versions, growth.agent_runs from anon;

notify pgrst, 'reload schema';
