-- ============================================================================
-- Migration 0223 — Platform team tasks.
--
-- Lets CloudTech staff give each other work inside the Platform console:
-- "Call these 5 firms", "Fix Bola Ajibola's invoice", "Prepare the demo".
-- Lives in the growth schema (platform-staff only, same access helpers) but
-- is not limited to sales: a task can optionally point at a lead and/or a
-- firm's organisation.
--
--  * growth.tasks — title, details, assignee (must be a platform user), due,
--    priority, status (to do / in progress / done / cancelled).
--  * growth.task_comments — short back-and-forth on a task.
--  * Any platform user can see and work on tasks; only the creator or a
--    platform owner/admin can delete one.
--  * A task linked to a lead is noted on that lead's history when created
--    and when finished.
-- ============================================================================

create table growth.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 300),
  description text check (description is null or length(description) <= 10000),
  status text not null default 'todo' check (status in ('todo', 'in_progress', 'done', 'cancelled')),
  priority text not null default 'medium' check (priority in ('low', 'medium', 'high', 'urgent')),
  assignee_id uuid not null references public.profiles(id) on delete cascade,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  due_at timestamptz,
  lead_id uuid references growth.leads(id) on delete set null,
  organization_id uuid references public.organizations(id) on delete set null,
  completed_at timestamptz,
  completed_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index tasks_assignee_idx on growth.tasks (assignee_id, status);
create index tasks_creator_idx on growth.tasks (created_by, status);
create index tasks_lead_idx on growth.tasks (lead_id) where lead_id is not null;

create table growth.task_comments (
  id uuid primary key default gen_random_uuid(),
  task_id uuid not null references growth.tasks(id) on delete cascade,
  author_id uuid references public.profiles(id) on delete set null default auth.uid(),
  body text not null check (length(trim(body)) between 1 and 5000),
  created_at timestamptz not null default now()
);
create index task_comments_task_idx on growth.task_comments (task_id, created_at);

create or replace function growth.tasks_before_write()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
begin
  if not exists (select 1 from public.profiles p where p.id = new.assignee_id and p.is_platform_admin) then
    raise exception 'Tasks can only be given to platform users';
  end if;
  new.title := trim(new.title);
  new.updated_at := now();
  if tg_op = 'INSERT' or new.status is distinct from old.status then
    if new.status = 'done' then
      new.completed_at := coalesce(new.completed_at, now());
      new.completed_by := coalesce(new.completed_by, auth.uid());
    else
      new.completed_at := null;
      new.completed_by := null;
    end if;
  end if;
  return new;
end;
$$;
create trigger tasks_before_write before insert or update on growth.tasks
  for each row execute function growth.tasks_before_write();

-- Note linked tasks on the lead's history.
create or replace function growth.tasks_after_write()
returns trigger
language plpgsql
security definer
set search_path = growth, public
as $$
declare
  who text;
begin
  if new.lead_id is null then return null; end if;
  select coalesce(full_name, email) into who from public.profiles where id = new.assignee_id;
  if tg_op = 'INSERT' then
    insert into growth.activities (lead_id, type, body, meta, actor_id)
    values (new.lead_id, 'note', 'Task for ' || coalesce(who, 'a team member') || ': ' || new.title,
            jsonb_build_object('task_id', new.id), auth.uid());
  elsif new.status = 'done' and old.status is distinct from 'done' then
    insert into growth.activities (lead_id, type, body, meta, actor_id)
    values (new.lead_id, 'note', 'Task done: ' || new.title, jsonb_build_object('task_id', new.id), auth.uid());
  end if;
  return null;
end;
$$;
create trigger tasks_after_write after insert or update on growth.tasks
  for each row execute function growth.tasks_after_write();

alter table growth.tasks enable row level security;
alter table growth.task_comments enable row level security;

create policy tasks_select on growth.tasks for select to authenticated using (growth.has_access());
create policy tasks_insert on growth.tasks for insert to authenticated with check (growth.has_access() and created_by = auth.uid());
create policy tasks_update on growth.tasks for update to authenticated using (growth.has_access()) with check (growth.has_access());
create policy tasks_delete on growth.tasks for delete to authenticated using (growth.has_access() and (created_by = auth.uid() or growth.can_admin()));

create policy task_comments_select on growth.task_comments for select to authenticated using (growth.has_access());
create policy task_comments_insert on growth.task_comments for insert to authenticated with check (growth.has_access() and author_id = auth.uid());
create policy task_comments_delete on growth.task_comments for delete to authenticated using (growth.has_access() and author_id = auth.uid());

grant select, insert, update, delete on growth.tasks, growth.task_comments to authenticated;
grant all on growth.tasks, growth.task_comments to service_role;
revoke all on growth.tasks, growth.task_comments from anon;

notify pgrst, 'reload schema';
