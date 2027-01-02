-- "select e into row_variable" puts the whole row in the first column (id) and fails with
-- "invalid input syntax for type uuid" as soon as a row matches. "select e.*" fills the columns.
CREATE OR REPLACE FUNCTION public.resolve_import_cleaner(p_school_id uuid, p_full_name text, p_employee_no text, p_residence_no text, p_labour_source labour_source)
 RETURNS TABLE(id uuid, full_name text, employee_no text, operation text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  matched public.employees;
  employee_no_match public.employees;
  residence_match public.employees;
  assignment_id uuid;
begin
  if not public.has_role('admin', 'project_manager', 'area_engineer') then
    raise exception 'غير مصرح باستيراد عمال النظافة';
  end if;
  if nullif(btrim(p_full_name), '') is null then
    raise exception 'اسم عامل النظافة مطلوب';
  end if;

  if nullif(btrim(p_employee_no), '') is not null then
    select e.* into employee_no_match from public.employees e
    where e.employee_no = btrim(p_employee_no)
    limit 1;
    if employee_no_match.id is not null and employee_no_match.category <> 'cleaner' then
      raise exception 'الرقم الوظيفي مسجل لموظف ليس عامل نظافة';
    end if;
    if employee_no_match.id is not null and exists (
      select 1 from public.employees e
      where e.employee_no = btrim(p_employee_no) and e.id <> employee_no_match.id
    ) then
      raise exception 'الرقم الوظيفي مرتبط بأكثر من موظف';
    end if;
  end if;
  if nullif(btrim(p_residence_no), '') is not null then
    select e.* into residence_match from public.employees e
    where e.residence_no = btrim(p_residence_no)
    limit 1;
    if residence_match.id is not null and residence_match.category <> 'cleaner' then
      raise exception 'رقم الإقامة مسجل لموظف ليس عامل نظافة';
    end if;
    if residence_match.id is not null and exists (
      select 1 from public.employees e
      where e.residence_no = btrim(p_residence_no)
        and e.id <> residence_match.id
    ) then
      raise exception 'رقم الإقامة مرتبط بأكثر من موظف';
    end if;
  end if;

  if employee_no_match.id is not null and residence_match.id is not null
    and employee_no_match.id <> residence_match.id then
    raise exception 'الرقم الوظيفي ورقم الإقامة يخصان موظفين مختلفين';
  end if;
  if employee_no_match.id is not null then
    matched := employee_no_match;
  elsif residence_match.id is not null then
    matched := residence_match;
  end if;

  if matched.id is null then
    select e.* into matched from public.employees e
    where e.category = 'cleaner'
      and lower(regexp_replace(
        translate(btrim(e.full_name), 'أإآٱى', 'ااااي'),
        '\s+', ' ', 'g'
      )) = lower(regexp_replace(
        translate(btrim(p_full_name), 'أإآٱى', 'ااااي'),
        '\s+', ' ', 'g'
      ))
    limit 1;
    if matched.id is not null and exists (
      select 1 from public.employees e
      where e.category = 'cleaner'
        and lower(regexp_replace(
          translate(btrim(e.full_name), 'أإآٱى', 'ااااي'),
          '\s+', ' ', 'g'
        )) = lower(regexp_replace(
          translate(btrim(p_full_name), 'أإآٱى', 'ااااي'),
          '\s+', ' ', 'g'
        ))
        and e.id <> matched.id
    ) then
      raise exception 'اسم عامل النظافة يطابق أكثر من موظف';
    end if;
  end if;

  if matched.id is null then
    insert into public.employees (
      full_name, employee_no, residence_no, category, job_title
    ) values (
      btrim(p_full_name), nullif(btrim(p_employee_no), ''),
      nullif(btrim(p_residence_no), ''), 'cleaner', 'عامل نظافة'
    )
    returning * into matched;
  else
    if nullif(btrim(p_employee_no), '') is not null
      and matched.employee_no is not null
      and matched.employee_no <> btrim(p_employee_no) then
      raise exception 'الرقم الوظيفي يختلف عن رقم الموظف المطابق';
    end if;
    if nullif(btrim(p_residence_no), '') is not null
      and matched.residence_no is not null
      and matched.residence_no <> btrim(p_residence_no) then
      raise exception 'رقم الإقامة يختلف عن الموظف المطابق';
    end if;
    if nullif(btrim(p_employee_no), '') is not null and exists (
      select 1 from public.employees e
      where e.employee_no = btrim(p_employee_no) and e.id <> matched.id
    ) then
      raise exception 'الرقم الوظيفي مسجل لموظف آخر';
    end if;
    if nullif(btrim(p_residence_no), '') is not null and exists (
      select 1 from public.employees e
      where e.residence_no = btrim(p_residence_no) and e.id <> matched.id
    ) then
      raise exception 'رقم الإقامة مسجل لموظف آخر';
    end if;
    update public.employees e set
      employee_no = coalesce(e.employee_no, nullif(btrim(p_employee_no), '')),
      residence_no = coalesce(e.residence_no, nullif(btrim(p_residence_no), ''))
    where e.id = matched.id
    returning * into matched;
  end if;

  select a.id into assignment_id from public.cleaner_assignments a
  where a.employee_id = matched.id
  for update;
  if assignment_id is null then
    insert into public.cleaner_assignments (school_id, employee_id, labour_source)
    values (p_school_id, matched.id, p_labour_source);
    operation := 'created';
  else
    update public.cleaner_assignments a set
      school_id = p_school_id,
      labour_source = p_labour_source
    where a.id = assignment_id;
    operation := 'updated';
  end if;

  id := matched.id;
  full_name := matched.full_name;
  employee_no := matched.employee_no;
  return next;
end;
$function$;

CREATE OR REPLACE FUNCTION public.assign_schools(p_employee_id uuid, p_service text, p_ministry_numbers text[], p_on_conflict text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  employee_row public.employees;
  ministry_number text;
  matching_school public.schools;
  existing_assignment public.school_supervisor_assignments;
  outcome text;
  result_rows jsonb := '[]'::jsonb;
  seen_school_ids uuid[] := '{}';
  matched_count integer := 0;
  not_found_count integer := 0;
  conflict_count integer := 0;
begin
  if auth.uid() is null or not public.has_permission('workforce.assign_schools') then
    raise exception 'غير مصرح بإسناد المدارس للمشرفين';
  end if;
  if p_service is null or p_service not in ('maintenance', 'cleaning') then
    raise exception 'نوع خدمة الإسناد غير صالح';
  end if;
  if p_on_conflict is null or p_on_conflict not in ('skip', 'move') then
    raise exception 'خيار التعارض يجب أن يكون skip أو move';
  end if;
  if p_ministry_numbers is null or cardinality(p_ministry_numbers) > 5000 then
    raise exception 'قائمة الأرقام الوزارية مطلوبة ولا تتجاوز 5000 رقماً';
  end if;

  select e.* into employee_row
  from public.employees e
  where e.id = p_employee_id
    and e.category = 'supervisor'
    and e.status = 'active'
  for update;
  if not found then
    raise exception 'الموظف غير موجود أو ليس مشرفاً نشطاً';
  end if;

  perform s.id
  from public.schools s
  where s.ministry_key = any(array(
    select public.normalize_ministry_number(value)
    from unnest(p_ministry_numbers) as input(value)
  ))
  order by s.id
  for update;

  for ministry_number in
    select value from unnest(p_ministry_numbers) with ordinality as input(value, position)
    order by position
  loop
    ministry_number := public.normalize_ministry_number(ministry_number);
    if ministry_number = '' then
      outcome := 'not_found';
      result_rows := result_rows || jsonb_build_array(jsonb_build_object(
        'ministry_number', ministry_number, 'school_id', null, 'school_name', null,
        'status', outcome, 'reason', 'empty_ministry_number'
      ));
      not_found_count := not_found_count + 1;
      continue;
    end if;

    select s.* into matching_school
    from public.schools s
    where s.ministry_key = ministry_number
    order by s.id
    limit 1;
    if not found then
      outcome := 'not_found';
      result_rows := result_rows || jsonb_build_array(jsonb_build_object(
        'ministry_number', ministry_number, 'school_id', null, 'school_name', null,
        'status', outcome
      ));
      not_found_count := not_found_count + 1;
      continue;
    end if;

    if (select count(*) from public.schools s where s.ministry_key = ministry_number) > 1 then
      outcome := 'conflict';
      result_rows := result_rows || jsonb_build_array(jsonb_build_object(
        'ministry_number', ministry_number, 'school_id', null, 'school_name', null,
        'status', outcome, 'reason', 'duplicate_ministry_number'
      ));
      conflict_count := conflict_count + 1;
      continue;
    end if;

    if matching_school.id = any(seen_school_ids) then
      outcome := 'conflict';
      result_rows := result_rows || jsonb_build_array(jsonb_build_object(
        'ministry_number', ministry_number, 'school_id', matching_school.id, 'school_name', matching_school.name,
        'status', outcome, 'reason', 'duplicate_input'
      ));
      conflict_count := conflict_count + 1;
      continue;
    end if;
    seen_school_ids := array_append(seen_school_ids, matching_school.id);

    select a.* into existing_assignment
    from public.school_supervisor_assignments a
    where a.school_id = matching_school.id
      and a.service = p_service
      and a.valid_to is null
    for update;

    if existing_assignment.id is not null and existing_assignment.employee_id = p_employee_id then
      outcome := 'matched';
    elsif existing_assignment.id is not null and p_on_conflict = 'skip' then
      outcome := 'conflict';
    else
      if existing_assignment.id is not null then
        if current_date < existing_assignment.valid_from then
          raise exception 'لا يمكن نقل إسناد لم يبدأ بعد';
        end if;
        update public.school_supervisor_assignments
        set valid_to = current_date
        where id = existing_assignment.id;
      end if;

      insert into public.school_supervisor_assignments (
        school_id, employee_id, service, valid_from, assigned_by
      )
      values (matching_school.id, p_employee_id, p_service, current_date, auth.uid());
      outcome := 'matched';
    end if;

    result_rows := result_rows || jsonb_build_array(jsonb_build_object(
      'ministry_number', ministry_number,
      'school_id', matching_school.id,
      'school_name', matching_school.name,
      'status', outcome
    ));
    if outcome = 'matched' then
      matched_count := matched_count + 1;
    else
      conflict_count := conflict_count + 1;
    end if;
  end loop;

  insert into public.audit_log (actor, action, table_name, row_id, details)
  values (
    auth.uid(),
    'assign_school_supervisors',
    'school_supervisor_assignments',
    p_employee_id::text,
    jsonb_build_object(
      'employee_id', p_employee_id, 'service', p_service, 'on_conflict', p_on_conflict,
      'matched', matched_count, 'not_found', not_found_count, 'conflicts', conflict_count,
      'results', result_rows
    )
  );

  return jsonb_build_object(
    'matched', matched_count, 'not_found', not_found_count,
    'conflicts', conflict_count, 'results', result_rows
  );
end;
$function$;

-- Adds one cleaner from the placement page. Unlike the import, it never moves a placed worker
-- and never creates a second record for a residence number that is already registered.
create or replace function public.add_cleaner_to_school(
  p_school_id uuid,
  p_full_name text,
  p_residence_no text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  clean_name text := regexp_replace(btrim(coalesce(p_full_name, '')), '\s+', ' ', 'g');
  clean_residence text := upper(regexp_replace(
    translate(coalesce(p_residence_no, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
    '[[:space:]-]', '', 'g'
  ));
  registered record;
  matches integer := 0;
  worker_id uuid;
begin
  if not public.has_role('admin', 'project_manager', 'area_engineer') then
    raise exception 'غير مصرح بإضافة عمال النظافة';
  end if;
  if clean_name = '' then
    raise exception 'اسم عامل النظافة مطلوب';
  end if;
  if clean_residence = '' then
    raise exception 'رقم الإقامة مطلوب';
  end if;
  if not exists (select 1 from public.schools s where s.id = p_school_id) then
    raise exception 'المدرسة غير موجودة';
  end if;

  -- Two people adding the same number at the same moment must not both succeed.
  perform pg_advisory_xact_lock(hashtextextended('cleaner-residence:' || clean_residence, 0));

  for registered in
    select e.id, e.full_name, e.category, e.status, s.name as school_name, a.id as assignment_id
    from public.employees e
    left join public.cleaner_assignments a on a.employee_id = e.id
    left join public.schools s on s.id = a.school_id
    where upper(regexp_replace(
      translate(coalesce(e.residence_no, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
      '[[:space:]-]', '', 'g'
    )) = clean_residence
    order by (a.id is not null) desc, e.created_at, e.id
  loop
    matches := matches + 1;
    if registered.assignment_id is not null then
      raise exception 'رقم الإقامة مسجل للعامل % في مدرسة %. لنقله احذفه من مدرسته الحالية أولاً ثم أضفه هنا.',
        registered.full_name, registered.school_name;
    end if;
    if registered.category <> 'cleaner' then
      raise exception 'رقم الإقامة مسجل للموظف % وهو ليس عامل نظافة.', registered.full_name;
    end if;
    if registered.status <> 'active' then
      raise exception 'رقم الإقامة مسجل للعامل % وحالته غير نشطة. فعّله من القوى العاملة أولاً.', registered.full_name;
    end if;
    if lower(regexp_replace(btrim(registered.full_name), '\s+', ' ', 'g')) <> lower(clean_name) then
      raise exception 'رقم الإقامة مسجل باسم %. اكتب الاسم نفسه لتسكينه، أو راجع رقم الإقامة.', registered.full_name;
    end if;
    worker_id := registered.id;
  end loop;

  if matches > 1 then
    raise exception 'رقم الإقامة مسجل لأكثر من موظف. صحّح السجلات المكررة من القوى العاملة أولاً.';
  end if;

  if worker_id is null then
    insert into public.employees (full_name, residence_no, category, job_title)
    values (clean_name, clean_residence, 'cleaner', 'عامل نظافة')
    returning id into worker_id;
  end if;

  insert into public.cleaner_assignments (school_id, employee_id, labour_source)
  values (p_school_id, worker_id, 'ajeer');
  return worker_id;
end;
$$;

revoke all on function public.add_cleaner_to_school(uuid, text, text) from public, anon;
grant execute on function public.add_cleaner_to_school(uuid, text, text) to authenticated;
