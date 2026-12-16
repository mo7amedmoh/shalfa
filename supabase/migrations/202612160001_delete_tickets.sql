-- Delete selected tickets from the ticket database.
-- Only users with tickets.settings may delete. Every deleted row is copied in full
-- into audit_log (action TICKET_DELETE) so it can be restored if needed.

create or replace function public.delete_tickets(
  p_ticket_ids uuid[],
  p_reason text
)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  reason_text text;
  selected_count integer;
  deleted_count integer;
begin
  if auth.uid() is null or not public.has_permission('tickets.settings') then
    raise exception 'غير مصرح بحذف البلاغات';
  end if;
  reason_text := nullif(btrim(p_reason), '');
  if reason_text is null then
    raise exception 'سبب الحذف مطلوب';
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
  get diagnostics selected_count = row_count;
  if selected_count <> cardinality(p_ticket_ids) then
    raise exception 'تعذر العثور على جميع البلاغات المحددة';
  end if;

  insert into public.audit_log (actor, action, table_name, row_id, details)
  select
    auth.uid(),
    'TICKET_DELETE',
    'tickets',
    t.id::text,
    jsonb_build_object('case_id', t.case_id, 'reason', reason_text, 'row', to_jsonb(t))
  from public.tickets as t
  where t.id = any(p_ticket_ids);

  delete from public.tickets as t
  where t.id = any(p_ticket_ids);
  get diagnostics deleted_count = row_count;

  return deleted_count;
end;
$$;

revoke all on function public.delete_tickets(uuid[], text) from public, anon, authenticated;
grant execute on function public.delete_tickets(uuid[], text) to authenticated;
