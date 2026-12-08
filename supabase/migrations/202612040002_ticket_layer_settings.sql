alter table public.ticket_layer_map
  add column responsibility_override text
    check (responsibility_override in ('maintenance', 'cleaning', 'contractor'));

revoke all on public.ticket_layer_map from public, anon, authenticated;
grant select on public.ticket_layer_map to authenticated;

drop policy if exists ticket_layer_map_manage on public.ticket_layer_map;

create or replace function public.get_ticket_layer_settings()
returns table (
  id uuid,
  kind text,
  raw_key text,
  display_text text,
  category_id uuid,
  responsibility_override text,
  ticket_count bigint,
  is_mapped boolean
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.has_permission('tickets.settings') then
    raise exception 'غير مصرح بعرض إعدادات نصوص الطبقات';
  end if;

  return query
  with layer_counts as (
    select 'layer2'::text as layer_kind, t.layer2_key as layer_key,
      min(t.layer2_raw) as source_text, count(*)::bigint as stored_count
    from public.tickets t
    where t.layer2_key is not null and btrim(t.layer2_key) <> ''
    group by t.layer2_key
    union all
    select 'layer3'::text, t.layer3_key,
      min(t.layer3_raw), count(*)::bigint
    from public.tickets t
    where t.layer3_key is not null and btrim(t.layer3_key) <> ''
    group by t.layer3_key
  )
  select m.id, m.kind, m.raw_key, coalesce(c.source_text, m.display_text),
    coalesce(m.override_category_id, m.category_id),
    m.responsibility_override,
    coalesce(c.stored_count, 0)::bigint,
    true
  from public.ticket_layer_map m
  left join layer_counts c on c.layer_kind = m.kind and c.layer_key = m.raw_key
  union all
  select null::uuid, c.layer_kind, c.layer_key, coalesce(c.source_text, c.layer_key),
    null::uuid, null::text, c.stored_count, false
  from layer_counts c
  where not exists (
    select 1
    from public.ticket_layer_map m
    where m.kind = c.layer_kind and m.raw_key = c.layer_key
  )
  order by 2, 3;
end;
$$;

create or replace function public.save_ticket_layer_mapping(
  p_id uuid,
  p_kind text,
  p_raw_key text,
  p_display_text text,
  p_category_id uuid,
  p_responsibility_override text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  existing public.ticket_layer_map%rowtype;
  saved_id uuid;
  saved_action text;
begin
  if not public.has_permission('tickets.settings') then
    raise exception 'غير مصرح بتعديل نصوص الطبقات';
  end if;
  if p_kind is null
    or p_kind not in ('layer2', 'layer3')
    or nullif(btrim(p_raw_key), '') is null
    or nullif(btrim(p_display_text), '') is null
    or p_category_id is null
    or (p_responsibility_override is not null
      and p_responsibility_override not in ('maintenance', 'cleaning', 'contractor')) then
    raise exception 'بيانات نص الطبقة غير صالحة';
  end if;
  if not exists (select 1 from public.ticket_categories c where c.id = p_category_id) then
    raise exception 'الفئة المحددة غير موجودة';
  end if;

  if p_id is null then
    if exists (
      select 1 from public.ticket_layer_map m
      where m.kind = p_kind and m.raw_key = p_raw_key
    ) then
      raise exception 'نص الطبقة مسجل مسبقًا';
    end if;

    insert into public.ticket_layer_map (
      kind, raw_key, display_text, category_id, responsibility_override
    ) values (
      p_kind, p_raw_key, btrim(p_display_text), p_category_id, p_responsibility_override
    )
    returning id into saved_id;
    saved_action := 'TICKET_LAYER_MAPPING_CREATE';

    insert into public.audit_log (actor, action, table_name, row_id, details)
    values (
      auth.uid(), saved_action, 'ticket_layer_map', saved_id::text,
      jsonb_build_object(
        'kind', p_kind,
        'raw_key', p_raw_key,
        'display_text', btrim(p_display_text),
        'new', jsonb_build_object(
          'category_id', p_category_id,
          'responsibility_override', p_responsibility_override
        )
      )
    );
    return saved_id;
  end if;

  select * into existing
  from public.ticket_layer_map m
  where m.id = p_id
  for update;
  if not found then
    raise exception 'نص الطبقة المحدد غير موجود';
  end if;

  if coalesce(existing.override_category_id, existing.category_id) is distinct from p_category_id
    or existing.responsibility_override is distinct from p_responsibility_override then
    update public.ticket_layer_map
    set override_category_id = p_category_id,
        responsibility_override = p_responsibility_override
    where id = existing.id;

    insert into public.audit_log (actor, action, table_name, row_id, details)
    values (
      auth.uid(), 'TICKET_LAYER_MAPPING_UPDATE', 'ticket_layer_map', existing.id::text,
      jsonb_build_object(
        'kind', existing.kind,
        'raw_key', existing.raw_key,
        'display_text', existing.display_text,
        'changes', jsonb_build_object(
          'category_id', jsonb_build_object(
            'old', coalesce(existing.override_category_id, existing.category_id),
            'new', p_category_id
          ),
          'responsibility_override', jsonb_build_object(
            'old', existing.responsibility_override,
            'new', p_responsibility_override
          )
        )
      )
    );
  end if;

  return existing.id;
end;
$$;

revoke all on function public.get_ticket_layer_settings() from public, anon;
revoke all on function public.save_ticket_layer_mapping(uuid, text, text, text, uuid, text) from public, anon;
grant execute on function public.get_ticket_layer_settings() to authenticated;
grant execute on function public.save_ticket_layer_mapping(uuid, text, text, text, uuid, text) to authenticated;

notify pgrst, 'reload schema';
