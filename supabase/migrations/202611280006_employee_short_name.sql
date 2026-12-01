alter table public.employees
  add column if not exists short_name text;

grant select (short_name) on public.employees to authenticated;

create unique index if not exists employees_active_short_name_normalised_uidx
  on public.employees (
    btrim(public.normalise_plan_name(btrim(short_name)))
  )
  where status = 'active'
    and nullif(btrim(public.normalise_plan_name(btrim(short_name))), '') is not null;

create or replace function public.sync_employee_short_name_alias()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  normalized_short_name text;
begin
  normalized_short_name := nullif(
    btrim(public.normalise_plan_name(btrim(coalesce(new.short_name, '')))),
    ''
  );
  if normalized_short_name is null then
    return new;
  end if;

  insert into public.supervisor_aliases (alias_normalised, employee_id)
  values (normalized_short_name, new.id)
  on conflict (alias_normalised) do update
  set employee_id = excluded.employee_id
  where public.supervisor_aliases.employee_id = excluded.employee_id;

  if not found then
    raise exception 'الاسم المختصر مسجل كاسم بديل لموظف آخر';
  end if;

  return new;
end;
$$;

revoke all on function public.sync_employee_short_name_alias() from public, anon, authenticated;

drop trigger if exists employees_short_name_alias_sync on public.employees;
create trigger employees_short_name_alias_sync
after insert or update of short_name on public.employees
for each row
execute function public.sync_employee_short_name_alias();

drop function if exists public.update_employee_profile(uuid, text, text, text, text, text, text, text, uuid, text, text, text, text);

create or replace function public.update_employee_profile(
  p_employee_id uuid,
  p_full_name text,
  p_employee_no text,
  p_job_title text,
  p_category text,
  p_department text,
  p_phone text,
  p_project_name text,
  p_manager_id uuid,
  p_nationality text,
  p_hire_date text,
  p_status text,
  p_identity_card_path text,
  p_short_name text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_permission('settings.view') then
    raise exception 'غير مصرح بتعديل بيانات الموظفين';
  end if;
  if p_employee_id is null or nullif(btrim(p_full_name), '') is null then
    raise exception 'بيانات الموظف غير مكتملة';
  end if;

  update public.employees
  set full_name = btrim(p_full_name),
      employee_no = nullif(btrim(p_employee_no), ''),
      job_title = nullif(btrim(p_job_title), ''),
      category = p_category::public.employee_category,
      department = nullif(btrim(p_department), ''),
      phone = case
        when public.has_permission('workforce.view_contacts') then nullif(btrim(p_phone), '')
        else phone
      end,
      project_name = nullif(btrim(p_project_name), ''),
      manager_id = p_manager_id,
      nationality = nullif(btrim(p_nationality), ''),
      hire_date = nullif(p_hire_date, '')::date,
      status = p_status,
      identity_card_path = case
        when public.has_permission('workforce.view_id_image') then p_identity_card_path
        else identity_card_path
      end,
      short_name = nullif(btrim(p_short_name), '')
  where id = p_employee_id;

  insert into public.audit_log (action, table_name, row_id, details)
  values (
    'UPDATE_EMPLOYEE_PROFILE',
    'employees',
    p_employee_id::text,
    jsonb_build_object('employee_no', nullif(btrim(p_employee_no), ''), 'project_name', nullif(btrim(p_project_name), ''))
  );
end;
$$;

revoke all on function public.update_employee_profile(uuid, text, text, text, text, text, text, text, uuid, text, text, text, text, text) from public, anon;
grant execute on function public.update_employee_profile(uuid, text, text, text, text, text, text, text, uuid, text, text, text, text, text) to authenticated;

notify pgrst, 'reload schema';
