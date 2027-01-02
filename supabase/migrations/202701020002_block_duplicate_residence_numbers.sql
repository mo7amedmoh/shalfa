-- Every page and import writes to employees, so the residence number is checked here, once for all.
-- Older duplicates stay as they are: only a new or changed number is checked.
create or replace function public.normalize_residence_no(p_value text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select upper(regexp_replace(
    translate(coalesce(p_value, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'),
    '[[:space:]-]', '', 'g'
  ));
$$;

-- The index below runs this function for whoever writes the row, so signed-in users need it.
revoke all on function public.normalize_residence_no(text) from public, anon;
grant execute on function public.normalize_residence_no(text) to authenticated, service_role;

create index if not exists employees_residence_normalized_idx
  on public.employees (public.normalize_residence_no(residence_no));

create or replace function public.guard_employee_residence_no()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  next_residence text := public.normalize_residence_no(new.residence_no);
  registered record;
begin
  if (tg_op = 'INSERT' or new.full_name is distinct from old.full_name)
    and new.full_name !~ '[^0-9٠-٩۰-۹[:space:][:punct:]]' then
    raise exception 'اسم الموظف لا يمكن أن يكون أرقاماً فقط. تأكد من عدم تبديل الاسم ورقم الإقامة.';
  end if;

  if next_residence = '' then
    return new;
  end if;
  if tg_op = 'UPDATE' and next_residence = public.normalize_residence_no(old.residence_no) then
    return new;
  end if;
  if next_residence !~ '[0-9]' then
    raise exception 'رقم الإقامة يجب أن يحتوي على أرقام. تأكد من عدم تبديل الاسم ورقم الإقامة.';
  end if;

  -- Two people saving the same number at the same moment must not both succeed.
  perform pg_advisory_xact_lock(hashtextextended('employee-residence:' || next_residence, 0));

  select e.full_name, e.employee_no into registered
  from public.employees e
  where public.normalize_residence_no(e.residence_no) = next_residence
    and e.id <> new.id
  order by e.created_at, e.id
  limit 1;
  if found then
    raise exception 'رقم الإقامة مكرر: مسجل باسم %.',
      registered.full_name || coalesce(' (' || registered.employee_no || ')', '');
  end if;
  return new;
end;
$$;

revoke all on function public.guard_employee_residence_no() from public, anon, authenticated;

drop trigger if exists employees_residence_guard on public.employees;
create trigger employees_residence_guard
before insert or update of full_name, residence_no on public.employees
for each row execute function public.guard_employee_residence_no();
