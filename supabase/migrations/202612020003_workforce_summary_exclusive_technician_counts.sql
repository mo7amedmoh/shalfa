alter function public.workforce_summary()
  rename to workforce_summary_job_counts_base;

revoke all on function public.workforce_summary_job_counts_base() from public, anon, authenticated;

create function public.workforce_summary()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  summary jsonb;
  job_title_counts jsonb;
begin
  if auth.uid() is null or not public.has_permission('workforce.view') then
    raise exception 'غير مصرح بعرض ملخص القوى العاملة';
  end if;

  summary := public.workforce_summary_job_counts_base();

  select jsonb_build_object(
    'carpenter', count(*) filter (where specialty = 'carpenter')::integer,
    'hvac_technician', count(*) filter (where specialty = 'hvac_technician')::integer,
    'plumber', count(*) filter (where specialty = 'plumber')::integer,
    'electrician', count(*) filter (where specialty = 'electrician')::integer,
    'painter', count(*) filter (where specialty = 'painter')::integer,
    'tiler', count(*) filter (where specialty = 'tiler')::integer,
    'water_pump_technician', count(*) filter (where specialty = 'water_pump_technician')::integer,
    'mechanical_technician', count(*) filter (where specialty = 'mechanical_technician')::integer,
    'fire_safety_technician', count(*) filter (where specialty = 'fire_safety_technician')::integer
  )
  into job_title_counts
  from (
    select case
      when coalesce(e.job_title, '') ilike '%نجار%' then 'carpenter'
      when coalesce(e.job_title, '') ilike '%تكييف%'
        or coalesce(e.job_title, '') ilike '%تبريد%'
        or coalesce(e.job_title, '') ilike '%مكيف%' then 'hvac_technician'
      when coalesce(e.job_title, '') ilike '%سباك%'
        or coalesce(e.job_title, '') ilike '%سباكة%'
        or coalesce(e.job_title, '') ilike '%أعمال صحية%'
        or coalesce(e.job_title, '') ilike '%اعمال صحية%' then 'plumber'
      when coalesce(e.job_title, '') ilike '%كهرب%' then 'electrician'
      when coalesce(e.job_title, '') ilike '%دهان%'
        or coalesce(e.job_title, '') ilike '%طلاء%' then 'painter'
      when coalesce(e.job_title, '') ilike '%مبلط%'
        or coalesce(e.job_title, '') ilike '%بلاط%' then 'tiler'
      when coalesce(e.job_title, '') ilike '%مضخ%' then 'water_pump_technician'
      when coalesce(e.job_title, '') ilike '%ميكانيك%' then 'mechanical_technician'
      when coalesce(e.job_title, '') ilike '%سلامة%'
        or coalesce(e.job_title, '') ilike '%حريق%'
        or coalesce(e.job_title, '') ilike '%إطفاء%'
        or coalesce(e.job_title, '') ilike '%اطفاء%' then 'fire_safety_technician'
      else null
    end as specialty
    from public.employees e
    where e.status = 'active'
      and e.category = 'technician'
  ) technicians;

  return jsonb_set(
    jsonb_set(
      summary,
      '{employees,job_title_counts}',
      coalesce(job_title_counts, '{}'::jsonb),
      true
    ),
    '{employees,job_title_counts_are_technicians}',
    'true'::jsonb,
    true
  );
end;
$$;

revoke all on function public.workforce_summary() from public, anon;
grant execute on function public.workforce_summary() to authenticated;

notify pgrst, 'reload schema';
