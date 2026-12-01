create table if not exists public.report_kpi_snapshots (
  id uuid primary key default gen_random_uuid(),
  sla_warning integer not null check (sla_warning >= 0),
  sla_breached integer not null check (sla_breached >= 0),
  critical_open integer not null check (critical_open >= 0),
  avg_resolution_hours numeric(6, 1) not null check (avg_resolution_hours >= 0),
  uploaded_by uuid default auth.uid(),
  uploaded_at timestamptz not null default now()
);

alter table public.report_kpi_snapshots enable row level security;

revoke all on public.report_kpi_snapshots from public, anon, authenticated;
grant select, insert on public.report_kpi_snapshots to authenticated;

drop policy if exists report_kpi_snapshots_read on public.report_kpi_snapshots;
create policy report_kpi_snapshots_read on public.report_kpi_snapshots
  for select to authenticated
  using (public.has_permission('plans.view'));

drop policy if exists report_kpi_snapshots_insert on public.report_kpi_snapshots;
create policy report_kpi_snapshots_insert on public.report_kpi_snapshots
  for insert to authenticated
  with check (
    public.has_permission('tools.ticket_analysis')
    and uploaded_by = auth.uid()
  );
