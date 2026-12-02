alter function public.workforce_summary()
  rename to workforce_summary_base;

revoke all on function public.workforce_summary_base() from public, anon, authenticated;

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

  summary := public.workforce_summary_base();

  select to_jsonb(job_counts)
  into job_title_counts
  from (
    select
      count(*) filter (where coalesce(e.job_title, '') ilike '%نجار%')::integer as carpenter,
      count(*) filter (
        where coalesce(e.job_title, '') ilike '%تكييف%'
          or coalesce(e.job_title, '') ilike '%تبريد%'
          or coalesce(e.job_title, '') ilike '%مكيف%'
      )::integer as hvac_technician,
      count(*) filter (
        where coalesce(e.job_title, '') ilike '%سباك%'
          or coalesce(e.job_title, '') ilike '%سباكة%'
          or coalesce(e.job_title, '') ilike '%أعمال صحية%'
          or coalesce(e.job_title, '') ilike '%اعمال صحية%'
      )::integer as plumber,
      count(*) filter (where coalesce(e.job_title, '') ilike '%كهرب%')::integer as electrician,
      count(*) filter (
        where coalesce(e.job_title, '') ilike '%دهان%'
          or coalesce(e.job_title, '') ilike '%طلاء%'
      )::integer as painter,
      count(*) filter (
        where coalesce(e.job_title, '') ilike '%مبلط%'
          or coalesce(e.job_title, '') ilike '%بلاط%'
      )::integer as tiler,
      count(*) filter (where coalesce(e.job_title, '') ilike '%مضخ%')::integer as water_pump_technician,
      count(*) filter (where coalesce(e.job_title, '') ilike '%ميكانيك%')::integer as mechanical_technician,
      count(*) filter (
        where coalesce(e.job_title, '') ilike '%سلامة%'
          or coalesce(e.job_title, '') ilike '%حريق%'
          or coalesce(e.job_title, '') ilike '%إطفاء%'
          or coalesce(e.job_title, '') ilike '%اطفاء%'
      )::integer as fire_safety_technician
    from public.employees e
    where e.status = 'active'
  ) job_counts;

  return jsonb_set(
    summary,
    '{employees,job_title_counts}',
    coalesce(job_title_counts, '{}'::jsonb),
    true
  );
end;
$$;

revoke all on function public.workforce_summary() from public, anon;
grant execute on function public.workforce_summary() to authenticated;

notify pgrst, 'reload schema';
