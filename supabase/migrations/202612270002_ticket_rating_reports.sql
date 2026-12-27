-- Saved ticket rating reports: one row per uploaded sheet, append-only.
-- `file` holds the parsed Zone 6 tickets; `summary` keeps the headline figures
-- so the period list can be read without loading the tickets.
create table if not exists public.ticket_rating_reports (
  id uuid primary key default gen_random_uuid(),
  uploaded_at timestamptz not null default now(),
  uploaded_by uuid not null default auth.uid() references public.profiles(id),
  file_name text not null check (length(file_name) between 1 and 300),
  first_date date,
  last_date date,
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  file jsonb not null check (
    jsonb_typeof(file) = 'object'
    and coalesce(jsonb_typeof(file -> 'tickets'), '') = 'array'
    and file -> 'tickets' <> '[]'::jsonb
  ),
  check (first_date <= last_date)
);

create index if not exists ticket_rating_reports_period_idx
  on public.ticket_rating_reports (last_date desc, uploaded_at desc);

alter table public.ticket_rating_reports enable row level security;

revoke all on public.ticket_rating_reports from public, anon, authenticated;
grant select on public.ticket_rating_reports to authenticated;
grant insert (file_name, first_date, last_date, summary, file)
  on public.ticket_rating_reports to authenticated;

drop policy if exists ticket_rating_reports_read on public.ticket_rating_reports;
create policy ticket_rating_reports_read on public.ticket_rating_reports
  for select to authenticated
  using (public.has_permission('tickets.view'));

drop policy if exists ticket_rating_reports_insert on public.ticket_rating_reports;
create policy ticket_rating_reports_insert on public.ticket_rating_reports
  for insert to authenticated
  with check (uploaded_by = auth.uid() and public.has_permission('tickets.import'));

notify pgrst, 'reload schema';
