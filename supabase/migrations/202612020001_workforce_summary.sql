create or replace function public.workforce_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_permission('workforce.view') then
    raise exception 'غير مصرح بعرض ملخص القوى العاملة';
  end if;

  return (
    with active_schools as (
      select s.id
      from public.schools s
      where s.missing_from_sheet_at is null
    ),
    active_supervisor_assignments as (
      select
        a.school_id,
        a.employee_id,
        a.service
      from public.school_supervisor_assignments a
      join active_schools s on s.id = a.school_id
      where a.valid_to is null
    ),
    active_supervisors as (
      select e.id, e.short_name
      from public.employees e
      where e.status = 'active'
        and e.category = 'supervisor'
        and coalesce(e.job_title, '') !~ '(حارس|بواب)'
    ),
    supervisor_school_counts as (
      select
        s.id as employee_id,
        count(distinct a.school_id) filter (where a.service = 'maintenance')::integer
          as maintenance_school_count,
        count(distinct a.school_id) filter (where a.service = 'cleaning')::integer
          as cleaning_school_count
      from active_supervisors s
      left join active_supervisor_assignments a on a.employee_id = s.id
      group by s.id
    )
    select jsonb_build_object(
      'employees', jsonb_build_object(
        'active_total', (
          select count(*)::integer
          from public.employees e
          where e.status = 'active'
        ),
        'active_by_category', coalesce((
          select jsonb_object_agg(category_counts.category, category_counts.employee_count)
          from (
            select e.category::text as category, count(*)::integer as employee_count
            from public.employees e
            where e.status = 'active'
            group by e.category
          ) category_counts
        ), '{}'::jsonb),
        'cleaner_assignments', (
          select count(*)::integer
          from public.cleaner_assignments
        )
      ),
      'schools', jsonb_build_object(
        'active_total', (
          select count(*)::integer
          from active_schools
        ),
        'with_maintenance_supervisor', (
          select count(distinct a.school_id)::integer
          from active_supervisor_assignments a
          where a.service = 'maintenance'
        ),
        'with_cleaning_supervisor', (
          select count(distinct a.school_id)::integer
          from active_supervisor_assignments a
          where a.service = 'cleaning'
        ),
        'with_gatekeeper', (
          select count(*)::integer
          from active_schools s
          where exists (
            select 1
            from public.gatekeepers g
            where g.school_id = s.id
              and g.employee_id is not null
          )
        )
      ),
      'supervisors', coalesce((
        select jsonb_agg(
          jsonb_build_object(
            'short_name', s.short_name,
            'maintenance_school_count', c.maintenance_school_count,
            'cleaning_school_count', c.cleaning_school_count
          )
          order by s.short_name nulls last, s.id
        )
        from active_supervisors s
        join supervisor_school_counts c on c.employee_id = s.id
      ), '[]'::jsonb),
      'data_gaps', jsonb_build_object(
        'active_employees_missing_phone', (
          select count(*)::integer
          from public.employees e
          where e.status = 'active'
            and nullif(btrim(e.phone), '') is null
        ),
        'active_employees_missing_residence_no', (
          select count(*)::integer
          from public.employees e
          where e.status = 'active'
            and nullif(btrim(e.residence_no), '') is null
        ),
        'gatekeepers_without_employee', (
          select count(*)::integer
          from public.gatekeepers g
          where g.employee_id is null
        )
      )
    )
  );
end;
$$;

revoke all on function public.workforce_summary() from public, anon;
grant execute on function public.workforce_summary() to authenticated;
