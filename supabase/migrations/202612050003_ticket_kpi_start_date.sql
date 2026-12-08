alter table public.app_settings
  add column if not exists ticket_kpi_start_date date not null default '2026-10-01';
