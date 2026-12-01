create or replace function public.employee_import_normalize_category(p_value text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  raw_category text := nullif(btrim(coalesce(p_value, '')), '');
  normalized_category text;
begin
  if raw_category is null then
    return null;
  end if;

  normalized_category := lower(btrim(regexp_replace(
    translate(
      regexp_replace(raw_category, '[ًٌٍَُِّْٰۖۗۘۙۚۛۜ۝۞ۣ۟۠ۡۢۤۥۦۧۨ۩۪ۭ۫۬ـ]', '', 'g'),
      'أإآٱىة',
      'اااايه'
    ),
    '[[:space:]]+',
    ' ',
    'g'
  )));

  if normalized_category = any(array[
    'engineer', 'supervisor', 'admin_staff', 'technician', 'driver', 'cleaner', 'gatekeeper'
  ]) then
    return normalized_category;
  elsif normalized_category like 'حارس%'
     or normalized_category like 'حراس%'
     or normalized_category like 'بواب%' then
    return 'gatekeeper';
  elsif normalized_category like 'مشرف%' then
    return 'supervisor';
  elsif normalized_category like 'مهندس%' then
    return 'engineer';
  elsif normalized_category like 'اداري%'
     or normalized_category like 'موظف اداري%'
     or normalized_category like 'شؤون اداريه%' then
    return 'admin_staff';
  elsif normalized_category like 'سائق%'
     or normalized_category like 'سواق%' then
    return 'driver';
  elsif normalized_category ~ '^(عامل(ه|ات|ون|ين)?|عمال).*(نظافه|تنظيف)$'
     or normalized_category like 'منظف%'
     or normalized_category like 'نظافه%'
     or normalized_category like 'تنظيف%' then
    return 'cleaner';
  elsif normalized_category like 'فني%'
     or normalized_category ~ '(كهرب|سباك|مبلط|دهان|نجار|بلاط|مكيف|تكييف|اعمال مدنيه)' then
    return 'technician';
  end if;

  return raw_category;
end;
$$;

revoke all on function public.employee_import_normalize_category(text) from public, anon, authenticated;

create or replace function public.employee_import_preview(p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rows jsonb := '[]'::jsonb;
  v_row jsonb;
  v_result jsonb;
  v_ordinal integer;
  v_employee_id uuid;
  v_category text;
begin
  if auth.uid() is null or not public.has_permission('workforce.import_employees') then
    raise exception 'غير مصرح بمعاينة استيراد الموظفين';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then
    raise exception 'بيانات الاستيراد يجب أن تكون قائمة صفوف';
  end if;
  if jsonb_array_length(p_rows) < 1 or jsonb_array_length(p_rows) > 2000 then
    raise exception 'ملف الاستيراد يجب أن يحتوي من صف واحد إلى 2000 صف';
  end if;

  for v_row, v_ordinal in
    select input_row.value, input_row.ordinal::integer
    from jsonb_array_elements(p_rows) with ordinality input_row(value, ordinal)
  loop
    if jsonb_typeof(v_row) = 'object' then
      v_category := public.employee_import_normalize_category(
        coalesce(v_row->>'category', v_row->>'employee_category')
      );
      if v_category is not null then
        v_row := jsonb_set(v_row, '{category}', to_jsonb(v_category), true);
      end if;
    end if;

    v_result := public.employee_import_preview_row(v_row, v_ordinal, p_rows);
    v_rows := v_rows || jsonb_build_array(v_result);
  end loop;

  for v_ordinal in 0..(jsonb_array_length(v_rows) - 1) loop
    v_result := v_rows->v_ordinal;
    v_employee_id := nullif(v_result->>'employee_id', '')::uuid;
    if v_employee_id is not null and exists (
      select 1
      from jsonb_array_elements(v_rows) other_row(value)
      where other_row.value->>'employee_id' = v_employee_id::text
        and (other_row.value->>'row')::integer <> (v_result->>'row')::integer
    ) then
      v_result := jsonb_set(v_result, '{status}', to_jsonb('conflict'::text));
      v_result := jsonb_set(
        v_result,
        '{errors}',
        coalesce(v_result->'errors', '[]'::jsonb) || jsonb_build_array('أكثر من صف يطابق الموظف نفسه')
      );
      v_result := jsonb_set(
        v_result,
        '{fingerprint}',
        to_jsonb(md5((v_result->>'fingerprint') || ':duplicate_employee'))
      );
      v_rows := jsonb_set(v_rows, array[v_ordinal::text], v_result);
    end if;
  end loop;
  return jsonb_build_object('rows', v_rows);
end;
$$;

revoke all on function public.employee_import_preview(jsonb) from public, anon;
grant execute on function public.employee_import_preview(jsonb) to authenticated;

notify pgrst, 'reload schema';
