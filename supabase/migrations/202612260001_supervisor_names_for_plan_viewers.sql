-- school_current_supervisors runs with the caller's rights, and employees_select
-- only exposes supervisors to admins and project managers. Other roles that may
-- read the assignments therefore got the supervisor id with an empty name.
-- Expose the name alone (no phone, nationality or other employee columns), and
-- only for employees who have a school supervisor assignment.
create or replace function public.assigned_supervisor_name(p_employee_id uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select e.full_name
  from public.employees e
  where e.id = p_employee_id
    and (auth.uid() is null or public.is_member())
    and exists (
      select 1
      from public.school_supervisor_assignments a
      where a.employee_id = e.id
    );
$$;

revoke all on function public.assigned_supervisor_name(uuid) from public, anon;
grant execute on function public.assigned_supervisor_name(uuid) to authenticated, service_role;

create or replace view public.school_current_supervisors
with (security_invoker = true)
as
select
  s.id as school_id,
  maintenance.employee_id as maintenance_supervisor_id,
  public.assigned_supervisor_name(maintenance.employee_id) as maintenance_supervisor_name,
  cleaning.employee_id as cleaning_supervisor_id,
  public.assigned_supervisor_name(cleaning.employee_id) as cleaning_supervisor_name
from public.schools s
left join public.school_supervisor_assignments maintenance
  on maintenance.school_id = s.id
  and maintenance.service = 'maintenance'
  and maintenance.valid_from <= current_date
  and (maintenance.valid_to is null or maintenance.valid_to >= current_date)
left join public.school_supervisor_assignments cleaning
  on cleaning.school_id = s.id
  and cleaning.service = 'cleaning'
  and cleaning.valid_from <= current_date
  and (cleaning.valid_to is null or cleaning.valid_to >= current_date);
