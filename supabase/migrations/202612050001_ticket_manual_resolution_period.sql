create or replace function public.list_manual_resolved_tickets(
  p_limit integer default 50,
  p_offset integer default 0,
  p_from timestamptz default null,
  p_to timestamptz default null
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
    and (p_from is null or t.created_at >= p_from)
    and (p_to is null or t.created_at < p_to)
  order by t.manual_resolved_at desc, t.case_id
  limit p_limit
  offset p_offset;
end;
$$;

revoke all on function public.list_manual_resolved_tickets(integer, integer, timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function public.list_manual_resolved_tickets(integer, integer, timestamptz, timestamptz) to authenticated;
