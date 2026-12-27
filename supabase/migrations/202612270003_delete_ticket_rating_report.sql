-- Delete one saved ticket rating report. Only tickets.settings may delete, and the
-- full row is copied into audit_log (action RATING_REPORT_DELETE) so it can be restored.
create or replace function public.delete_ticket_rating_report(p_report_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  report public.ticket_rating_reports%rowtype;
begin
  if auth.uid() is null or not public.has_permission('tickets.settings') then
    raise exception 'غير مصرح بحذف تقارير التقييمات';
  end if;

  delete from public.ticket_rating_reports as r
  where r.id = p_report_id
  returning r.* into report;
  if not found then
    raise exception 'التقرير غير موجود أو حُذف من قبل';
  end if;

  insert into public.audit_log (actor, action, table_name, row_id, details)
  values (
    auth.uid(),
    'RATING_REPORT_DELETE',
    'ticket_rating_reports',
    report.id::text,
    jsonb_build_object('file_name', report.file_name, 'row', to_jsonb(report))
  );
end;
$$;

revoke all on function public.delete_ticket_rating_report(uuid) from public, anon, authenticated;
grant execute on function public.delete_ticket_rating_report(uuid) to authenticated;

notify pgrst, 'reload schema';
