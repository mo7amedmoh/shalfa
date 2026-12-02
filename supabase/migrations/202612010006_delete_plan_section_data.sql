create or replace function public.delete_plan_section_data(p_key text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_kind text;
  v_is_active boolean;
  v_plan_type text;
  v_rows_deleted integer := 0;
  v_plans_deleted integer := 0;
begin
  if auth.uid() is null or not public.has_role('admin', 'project_manager') then
    raise exception 'غير مصرح بحذف بيانات القسم';
  end if;

  select section.kind, section.is_active
  into v_kind, v_is_active
  from public.plan_sections as section
  where section.key = p_key
  for update;

  if not found then
    raise exception 'القسم غير موجود';
  end if;
  if v_is_active then
    raise exception 'لا يمكن حذف بيانات قسم مفعّل';
  end if;

  v_plan_type := case
    when p_key = 'sewage_waste' then 'sewage_removal'
    else p_key
  end;

  if v_kind = 'monthly' then
    lock table public.monthly_plans, public.monthly_plan_rows
      in share row exclusive mode;

    delete from public.monthly_plan_rows as plan_row
    using public.monthly_plans as plan
    where plan_row.plan_id = plan.id
      and plan.plan_type = v_plan_type::public.plan_type;
    get diagnostics v_rows_deleted = row_count;

    delete from public.monthly_plans as plan
    where plan.plan_type = v_plan_type::public.plan_type;
    get diagnostics v_plans_deleted = row_count;
  elsif v_kind = 'general' then
    lock table public.general_plans, public.general_plan_rows
      in share row exclusive mode;

    delete from public.general_plan_rows as plan_row
    using public.general_plans as plan
    where plan_row.plan_id = plan.id
      and plan.plan_type = v_plan_type::public.general_plan_type;
    get diagnostics v_rows_deleted = row_count;

    delete from public.general_plans as plan
    where plan.plan_type = v_plan_type::public.general_plan_type;
    get diagnostics v_plans_deleted = row_count;
  else
    raise exception 'نوع القسم غير مدعوم';
  end if;

  insert into public.audit_log (actor, action, table_name, row_id, details)
  values (
    auth.uid(),
    'delete_plan_section_data',
    'plan_sections',
    p_key,
    jsonb_build_object(
      'kind', v_kind,
      'deleted_rows', v_rows_deleted,
      'deleted_plans', v_plans_deleted
    )
  );

  return jsonb_build_object(
    'deleted_rows', v_rows_deleted,
    'deleted_plans', v_plans_deleted
  );
end;
$$;

revoke all on function public.delete_plan_section_data(text) from public, anon, authenticated;
grant execute on function public.delete_plan_section_data(text) to authenticated;
