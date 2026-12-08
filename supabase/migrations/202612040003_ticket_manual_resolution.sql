alter table public.tickets
  add column manual_resolved boolean not null default false,
  add column manual_resolved_reason text,
  add column manual_resolved_by uuid,
  add column manual_resolved_at timestamptz,
  add constraint tickets_manual_resolution_fields_check check (
    (
      manual_resolved
      and nullif(btrim(manual_resolved_reason), '') is not null
      and manual_resolved_by is not null
      and manual_resolved_at is not null
    )
    or (
      not manual_resolved
      and manual_resolved_reason is null
      and manual_resolved_by is null
      and manual_resolved_at is null
    )
  );

create or replace function public.preserve_ticket_manual_resolution()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.manual_resolved := false;
    new.manual_resolved_reason := null;
    new.manual_resolved_by := null;
    new.manual_resolved_at := null;
  elsif current_setting('shalfa.ticket_manual_resolution_rpc', true) is distinct from 'on'
    or current_user is distinct from (
      select pg_catalog.pg_get_userbyid(proowner)
      from pg_catalog.pg_proc
      where oid = 'public.set_ticket_manual_resolution(uuid,boolean,text)'::pg_catalog.regprocedure
    ) then
    new.manual_resolved := old.manual_resolved;
    new.manual_resolved_reason := old.manual_resolved_reason;
    new.manual_resolved_by := old.manual_resolved_by;
    new.manual_resolved_at := old.manual_resolved_at;
  end if;
  return new;
end;
$$;

create trigger tickets_preserve_manual_resolution
before insert or update on public.tickets
for each row execute function public.preserve_ticket_manual_resolution();

create or replace function public.set_ticket_manual_resolution(
  p_ticket_id uuid,
  p_manual_resolved boolean,
  p_reason text
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  ticket_row public.tickets%rowtype;
  reason_text text;
begin
  if auth.uid() is null or not public.has_permission('tickets.settings') then
    raise exception 'غير مصرح بتعديل الاستثناء اليدوي للبلاغ';
  end if;
  if p_ticket_id is null or p_manual_resolved is null then
    raise exception 'بيانات الاستثناء اليدوي غير صالحة';
  end if;

  reason_text := nullif(btrim(p_reason), '');
  if reason_text is null then
    raise exception 'سبب الإجراء مطلوب';
  end if;

  select * into ticket_row
  from public.tickets
  where id = p_ticket_id
  for update;
  if not found then
    raise exception 'البلاغ المحدد غير موجود';
  end if;

  if p_manual_resolved
    and ticket_row.manual_resolved
    and ticket_row.manual_resolved_reason is not distinct from reason_text then
    return;
  end if;
  if not p_manual_resolved and not ticket_row.manual_resolved then
    raise exception 'البلاغ غير مستثنى حاليًا';
  end if;

  perform set_config('shalfa.ticket_manual_resolution_rpc', 'on', true);
  if p_manual_resolved then
    update public.tickets
    set manual_resolved = true,
        manual_resolved_reason = reason_text,
        manual_resolved_by = auth.uid(),
        manual_resolved_at = clock_timestamp()
    where id = ticket_row.id;
  else
    update public.tickets
    set manual_resolved = false,
        manual_resolved_reason = null,
        manual_resolved_by = null,
        manual_resolved_at = null
    where id = ticket_row.id;
  end if;

  insert into public.audit_log (actor, action, table_name, row_id, details)
  values (
    auth.uid(),
    case when p_manual_resolved then 'TICKET_MANUAL_RESOLVE' else 'TICKET_MANUAL_RESOLVE_CANCEL' end,
    'tickets',
    ticket_row.id::text,
    jsonb_build_object(
      'case_id', ticket_row.case_id,
      'manual_resolved', p_manual_resolved,
      'reason', reason_text,
      'previous_reason', ticket_row.manual_resolved_reason
    )
  );
end;
$$;

revoke all on function public.preserve_ticket_manual_resolution() from public, anon, authenticated;
revoke all on function public.set_ticket_manual_resolution(uuid, boolean, text) from public, anon, authenticated;
grant execute on function public.set_ticket_manual_resolution(uuid, boolean, text) to authenticated;

create or replace function public.set_tickets_manual_resolution(
  p_ticket_ids uuid[],
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  selected_ticket_id uuid;
  reason_text text;
  selected_count integer;
  locked_count integer;
begin
  if auth.uid() is null or not public.has_permission('tickets.settings') then
    raise exception 'غير مصرح باستثناء البلاغات يدويًا';
  end if;
  reason_text := nullif(btrim(p_reason), '');
  if reason_text is null then
    raise exception 'سبب الإجراء مطلوب';
  end if;
  if p_ticket_ids is null or cardinality(p_ticket_ids) = 0
    or array_position(p_ticket_ids, null) is not null then
    raise exception 'يجب تحديد بلاغ واحد على الأقل';
  end if;

  select count(distinct ticket_id)::integer
  into selected_count
  from unnest(p_ticket_ids) as selected_ids(ticket_id);
  if selected_count <> cardinality(p_ticket_ids) then
    raise exception 'تتضمن القائمة بلاغات مكررة';
  end if;

  perform t.id
  from public.tickets as t
  where t.id = any(p_ticket_ids)
  order by t.id
  for update;
  get diagnostics locked_count = row_count;
  if locked_count <> cardinality(p_ticket_ids) then
    raise exception 'تعذر العثور على جميع البلاغات المحددة';
  end if;

  for selected_ticket_id in
    select ticket_id
    from unnest(p_ticket_ids) as selected_ids(ticket_id)
    order by ticket_id
  loop
    perform public.set_ticket_manual_resolution(selected_ticket_id, true, reason_text);
  end loop;

  return locked_count;
end;
$$;

revoke all on function public.set_tickets_manual_resolution(uuid[], text) from public, anon, authenticated;
grant execute on function public.set_tickets_manual_resolution(uuid[], text) to authenticated;

create or replace function public.list_manual_resolved_tickets(
  p_limit integer default 50,
  p_offset integer default 0
)
returns table (
  id uuid,
  case_id text,
  manual_resolved_reason text,
  manual_resolved_by uuid,
  manual_resolved_at timestamptz,
  manual_resolved_by_name text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.has_permission('tickets.view') then
    raise exception 'غير مصرح بعرض البلاغات المستثناة';
  end if;
  if p_limit is null or p_limit < 1 or p_limit > 100
    or p_offset is null or p_offset < 0 then
    raise exception 'حدود عرض البلاغات المستثناة غير صالحة';
  end if;

  return query
  select
    t.id,
    t.case_id,
    t.manual_resolved_reason,
    t.manual_resolved_by,
    t.manual_resolved_at,
    coalesce(nullif(btrim(p.full_name), ''), 'مستخدم غير معروف')
  from public.tickets as t
  left join public.profiles as p on p.id = t.manual_resolved_by
  where t.manual_resolved
  order by t.manual_resolved_at desc, t.case_id
  limit p_limit
  offset p_offset;
end;
$$;

revoke all on function public.list_manual_resolved_tickets(integer, integer) from public, anon, authenticated;
grant execute on function public.list_manual_resolved_tickets(integer, integer) to authenticated;

notify pgrst, 'reload schema';
