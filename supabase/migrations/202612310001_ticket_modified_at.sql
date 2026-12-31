-- Date of the last modification reported by the ticket platform. When a ticket is still
-- "within SLA" on the platform after its original deadline, its SLA restarts from this date.
alter table public.tickets add column modified_at timestamptz;

comment on column public.tickets.modified_at is
  'Modification date from the uploaded file; restarts the SLA of open tickets the platform still reports as within SLA after the original deadline.';
