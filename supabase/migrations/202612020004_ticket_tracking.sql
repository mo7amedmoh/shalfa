create table public.ticket_priorities (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  label text not null,
  sort_order integer not null,
  is_critical boolean not null default false,
  receive_hours numeric not null check (receive_hours >= 0),
  resolve_hours numeric not null check (resolve_hours >= 0),
  warning_pct integer not null default 75 check (warning_pct between 0 and 100),
  check (btrim(key) <> '')
);

comment on column public.ticket_priorities.key is
  'Normalized priority text; normalization is performed by the importer.';

create table public.ticket_categories (
  id uuid primary key default gen_random_uuid(),
  key text not null unique,
  label text not null,
  sort_order integer not null,
  responsibility text not null
    check (responsibility in ('maintenance', 'cleaning', 'contractor_elevators', 'contractor_safety', 'none')),
  check (btrim(key) <> '')
);

create table public.ticket_layer_map (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('layer2', 'layer3')),
  raw_key text not null,
  display_text text not null,
  category_id uuid references public.ticket_categories(id) on delete set null,
  override_category_id uuid references public.ticket_categories(id) on delete set null,
  override_keywords text[],
  unique (kind, raw_key),
  check (btrim(raw_key) <> '')
);

comment on column public.ticket_layer_map.raw_key is
  'Normalized source layer text; normalization is performed by the importer.';

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  case_id text not null unique,
  priority_key text not null,
  priority_id uuid references public.ticket_priorities(id) on delete set null,
  status_raw text not null,
  slm_raw text not null,
  slm_status text not null check (slm_status in ('within', 'warning', 'breached', 'unknown')),
  created_at timestamptz not null,
  resolved_at timestamptz,
  description text not null default '',
  layer2_raw text,
  layer2_key text,
  layer3_raw text,
  layer3_key text,
  school_id uuid references public.schools(id) on delete set null,
  school_no_raw text,
  building_name text,
  school_type text,
  reopened boolean not null default false,
  needs_attention boolean not null default false,
  first_uploaded_at timestamptz not null default now(),
  last_uploaded_at timestamptz not null default now()
);

comment on column public.tickets.description is
  'Plain text only; HTML must be stripped by the importer before storage.';

create index tickets_created_at_idx on public.tickets (created_at);
create index tickets_school_id_idx on public.tickets (school_id);
create index tickets_status_raw_idx on public.tickets (status_raw);
create index tickets_slm_status_idx on public.tickets (slm_status);

alter table public.ticket_priorities enable row level security;
alter table public.ticket_categories enable row level security;
alter table public.ticket_layer_map enable row level security;
alter table public.tickets enable row level security;

revoke all on public.ticket_priorities, public.ticket_categories, public.ticket_layer_map, public.tickets
  from public, anon, authenticated;
grant select, insert, update, delete
  on public.ticket_priorities, public.ticket_categories, public.ticket_layer_map
  to authenticated;
grant select, insert, update on public.tickets to authenticated;

drop policy if exists ticket_priorities_read on public.ticket_priorities;
create policy ticket_priorities_read on public.ticket_priorities
  for select to authenticated
  using (public.has_permission('tickets.view'));
drop policy if exists ticket_priorities_manage on public.ticket_priorities;
create policy ticket_priorities_manage on public.ticket_priorities
  for all to authenticated
  using (public.has_permission('tickets.settings'))
  with check (public.has_permission('tickets.settings'));

drop policy if exists ticket_categories_read on public.ticket_categories;
create policy ticket_categories_read on public.ticket_categories
  for select to authenticated
  using (public.has_permission('tickets.view'));
drop policy if exists ticket_categories_manage on public.ticket_categories;
create policy ticket_categories_manage on public.ticket_categories
  for all to authenticated
  using (public.has_permission('tickets.settings'))
  with check (public.has_permission('tickets.settings'));

drop policy if exists ticket_layer_map_read on public.ticket_layer_map;
create policy ticket_layer_map_read on public.ticket_layer_map
  for select to authenticated
  using (public.has_permission('tickets.view'));
drop policy if exists ticket_layer_map_manage on public.ticket_layer_map;
create policy ticket_layer_map_manage on public.ticket_layer_map
  for all to authenticated
  using (public.has_permission('tickets.settings'))
  with check (public.has_permission('tickets.settings'));

drop policy if exists tickets_read on public.tickets;
create policy tickets_read on public.tickets
  for select to authenticated
  using (public.has_permission('tickets.view'));
drop policy if exists tickets_import_insert on public.tickets;
create policy tickets_import_insert on public.tickets
  for insert to authenticated
  with check (public.has_permission('tickets.import'));
drop policy if exists tickets_import_update on public.tickets;
create policy tickets_import_update on public.tickets
  for update to authenticated
  using (public.has_permission('tickets.import'))
  with check (public.has_permission('tickets.import'));

insert into public.permissions (key, group_key, label_ar, description, enforced_in_db) values
  ('tickets.view', 'tickets', 'عرض البلاغات', 'قراءة سجلات البلاغات وجداول تصنيفها', true),
  ('tickets.import', 'tickets', 'استيراد البلاغات', 'إدراج سجلات البلاغات وتحديثها', true),
  ('tickets.settings', 'tickets', 'إعدادات البلاغات', 'إدارة الأولويات والفئات ومطابقة الطبقات', true)
on conflict (key) do update
set group_key = excluded.group_key,
    label_ar = excluded.label_ar,
    description = excluded.description,
    enforced_in_db = true;

insert into public.role_permissions (role_id, permission_key)
select r.id, p.key
from public.roles r
cross join public.permissions p
where r.key = 'project_manager'
  and p.key in ('tickets.view', 'tickets.import', 'tickets.settings')
on conflict do nothing;
