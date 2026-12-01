create table if not exists public.plan_sections (
  key text primary key,
  kind text not null check (kind in ('monthly', 'general')),
  display_name text not null,
  is_active boolean not null default true,
  sort_order integer,
  updated_at timestamptz not null default now()
);

create or replace function public.touch_plan_sections_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists plan_sections_touch_updated_at on public.plan_sections;
create trigger plan_sections_touch_updated_at
before update on public.plan_sections
for each row execute function public.touch_plan_sections_updated_at();

alter table public.plan_sections enable row level security;
revoke all on public.plan_sections from public, anon;
grant select, update on public.plan_sections to authenticated;

drop policy if exists plan_sections_read on public.plan_sections;
create policy plan_sections_read on public.plan_sections
  for select to authenticated
  using (true);

drop policy if exists plan_sections_update on public.plan_sections;
create policy plan_sections_update on public.plan_sections
  for update to authenticated
  using (public.has_role('admin', 'project_manager'))
  with check (public.has_role('admin', 'project_manager'));

insert into public.plan_sections (key, kind, display_name, sort_order)
values
  ('maintenance', 'monthly', 'خطة الصيانة', 1),
  ('cleaning', 'monthly', 'خطة النظافة', 2),
  ('security_safety', 'monthly', 'خطة الأمن والسلامة', 3),
  ('elevators', 'monthly', 'خطة المصاعد', 4),
  ('gardening', 'general', 'البستنة', 1),
  ('landscaping', 'general', 'التنسيق', 2),
  ('sewage_waste', 'general', 'نزح مخلفات الصرف الصحي', 3),
  ('water_supply', 'general', 'توريد المياه', 4),
  ('tank_washing', 'general', 'غسيل الخزانات', 5),
  ('pest_control', 'general', 'مكافحة الآفات ورش المبيدات', 6),
  ('annual_readiness', 'general', 'خطط الاستعداد السنوية', 7)
on conflict (key) do nothing;
