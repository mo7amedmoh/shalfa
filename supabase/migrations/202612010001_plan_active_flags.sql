alter table public.monthly_plans
  add column if not exists is_active boolean not null default true;

alter table public.general_plans
  add column if not exists is_active boolean not null default true;

alter table public.custom_plans
  add column if not exists is_active boolean not null default true;

drop policy if exists custom_types_update on public.custom_plan_types;
create policy custom_types_update on public.custom_plan_types
  for update to authenticated
  using (public.has_role('admin', 'project_manager'))
  with check (public.has_role('admin', 'project_manager'));
