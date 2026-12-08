alter table public.ticket_priorities
  drop constraint if exists ticket_priorities_receive_hours_check,
  drop constraint if exists ticket_priorities_resolve_hours_check,
  add constraint ticket_priorities_receive_hours_positive check (receive_hours > 0),
  add constraint ticket_priorities_resolve_hours_positive check (resolve_hours > 0);

create or replace function public.save_ticket_priority_slas(p_settings jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  setting record;
  priority_row public.ticket_priorities%rowtype;
  settings_count integer;
  distinct_ids integer;
  stored_warning_pct integer;
begin
  if not public.has_permission('tickets.settings') then
    raise exception 'غير مصرح بتعديل إعدادات أولويات البلاغات';
  end if;

  if jsonb_typeof(p_settings) <> 'array' then
    raise exception 'إعدادات الأولويات غير صالحة';
  end if;

  select count(*), count(distinct item.value->>'id')
    into settings_count, distinct_ids
  from jsonb_array_elements(p_settings) as item(value);

  if settings_count <> 4 or distinct_ids <> 4
    or (select count(*) from public.ticket_priorities
        where key in ('حرج', 'مرتفع', 'متوسط', 'منخفض')) <> 4 then
    raise exception 'يجب إرسال إعدادات الأولويات الأربع كاملة';
  end if;

  if exists (
    select 1
    from jsonb_array_elements(p_settings) as item(value)
    where jsonb_typeof(item.value->'id') <> 'string'
      or jsonb_typeof(item.value->'receive_hours') <> 'number'
      or jsonb_typeof(item.value->'resolve_hours') <> 'number'
      or jsonb_typeof(item.value->'warning_remaining_pct') <> 'number'
      or coalesce((item.value->>'receive_hours')::numeric, 0) <= 0
      or coalesce((item.value->>'resolve_hours')::numeric, 0) <= 0
      or coalesce((item.value->>'warning_remaining_pct')::numeric, -1) < 0
      or coalesce((item.value->>'warning_remaining_pct')::numeric, 101) > 100
      or (item.value->>'warning_remaining_pct')::numeric
        <> trunc((item.value->>'warning_remaining_pct')::numeric)
  ) then
    raise exception 'المهل يجب أن تكون موجبة ونسبة التحذير عددًا صحيحًا من 0 إلى 100';
  end if;

  for setting in
    select parsed.id, parsed.receive_hours, parsed.resolve_hours,
      parsed.warning_remaining_pct
    from jsonb_to_recordset(p_settings) as parsed(
      id text,
      receive_hours numeric,
      resolve_hours numeric,
      warning_remaining_pct numeric
    )
  loop
    select * into priority_row
    from public.ticket_priorities
    where id::text = setting.id
      and key in ('حرج', 'مرتفع', 'متوسط', 'منخفض');

    if not found then
      raise exception 'إحدى الأولويات المحددة غير موجودة';
    end if;

    stored_warning_pct := 100 - setting.warning_remaining_pct::integer;
    if priority_row.receive_hours is distinct from setting.receive_hours
      or priority_row.resolve_hours is distinct from setting.resolve_hours
      or priority_row.warning_pct is distinct from stored_warning_pct then
      update public.ticket_priorities
      set receive_hours = setting.receive_hours,
          resolve_hours = setting.resolve_hours,
          warning_pct = stored_warning_pct
      where id = priority_row.id;

      insert into public.audit_log (actor, action, table_name, row_id, details)
      values (
        auth.uid(),
        'TICKET_PRIORITY_SLA_UPDATE',
        'ticket_priorities',
        priority_row.id::text,
        jsonb_build_object(
          'priority', priority_row.label,
          'changes', jsonb_build_object(
            'receive_hours', jsonb_build_object('old', priority_row.receive_hours, 'new', setting.receive_hours),
            'resolve_hours', jsonb_build_object('old', priority_row.resolve_hours, 'new', setting.resolve_hours),
            'warning_remaining_pct', jsonb_build_object(
              'old', 100 - priority_row.warning_pct,
              'new', setting.warning_remaining_pct
            )
          )
        )
      );
    end if;
  end loop;
end;
$$;

revoke all on function public.save_ticket_priority_slas(jsonb) from public, anon;
grant execute on function public.save_ticket_priority_slas(jsonb) to authenticated;

notify pgrst, 'reload schema';
