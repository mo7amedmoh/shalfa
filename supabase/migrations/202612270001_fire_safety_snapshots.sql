-- Fire safety dashboard: every sync stores one snapshot of both source sheets.
-- Snapshots are append-only, so earlier readings are never overwritten.
create table if not exists public.fire_safety_snapshots (
  id uuid primary key default gen_random_uuid(),
  synced_at timestamptz not null default now(),
  synced_by uuid not null default auth.uid() references public.profiles(id),
  systems jsonb not null check (jsonb_typeof(systems) = 'array' and jsonb_array_length(systems) > 0),
  visits jsonb not null check (jsonb_typeof(visits) = 'array' and jsonb_array_length(visits) > 0)
);

create index if not exists fire_safety_snapshots_synced_at_idx
  on public.fire_safety_snapshots (synced_at desc);

alter table public.fire_safety_snapshots enable row level security;

revoke all on public.fire_safety_snapshots from anon, authenticated;
grant select on public.fire_safety_snapshots to authenticated;
grant insert (systems, visits) on public.fire_safety_snapshots to authenticated;

drop policy if exists fire_safety_snapshots_read on public.fire_safety_snapshots;
create policy fire_safety_snapshots_read on public.fire_safety_snapshots
  for select to authenticated
  using (public.has_permission('schools.view'));

drop policy if exists fire_safety_snapshots_insert on public.fire_safety_snapshots;
create policy fire_safety_snapshots_insert on public.fire_safety_snapshots
  for insert to authenticated
  with check (synced_by = auth.uid() and public.has_role('admin', 'project_manager'));

-- Links to the two source sheets, kept out of the application code. A separate
-- table because app_config is readable by every member.
create table if not exists public.fire_safety_sources (
  id boolean primary key default true check (id),
  systems_url text not null check (systems_url like 'https://docs.google.com/spreadsheets/d/%'),
  visits_url text not null check (visits_url like 'https://docs.google.com/spreadsheets/d/%'),
  updated_at timestamptz not null default now(),
  updated_by uuid not null default auth.uid() references public.profiles(id)
);

alter table public.fire_safety_sources enable row level security;
revoke all on public.fire_safety_sources from anon, authenticated;
grant select, insert, update on public.fire_safety_sources to authenticated;

drop policy if exists fire_safety_sources_manage on public.fire_safety_sources;
create policy fire_safety_sources_manage on public.fire_safety_sources
  for all to authenticated
  using (public.has_role('admin', 'project_manager'))
  with check (updated_by = auth.uid() and public.has_role('admin', 'project_manager'));

drop trigger if exists audit_fire_safety_sources on public.fire_safety_sources;
create trigger audit_fire_safety_sources
  after insert or update on public.fire_safety_sources
  for each row execute function public.audit_row_change();

notify pgrst, 'reload schema';
