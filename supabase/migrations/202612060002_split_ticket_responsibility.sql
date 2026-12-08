alter table public.ticket_layer_map
  drop constraint if exists ticket_layer_map_responsibility_override_check;

update public.ticket_categories
set responsibility = 'contractor_elevators'
where key = 'كفاءة انظمة المصاعد'
  and responsibility is distinct from 'contractor_elevators';

update public.ticket_categories
set responsibility = 'contractor_safety'
where key = 'كفاءة انظمة الانذار وشبكة مكافحة الحريق'
  and responsibility is distinct from 'contractor_safety';

update public.ticket_layer_map m
set override_category_id = c.id,
    responsibility_override = 'contractor_safety'
from public.ticket_categories c
where c.key = 'كفاءة انظمة الانذار وشبكة مكافحة الحريق'
  and m.kind = 'layer3'
  and m.raw_key = 'بلاغات صيانة انظمة المراقبة'
  and (
    m.override_category_id is distinct from c.id
    or m.responsibility_override is distinct from 'contractor_safety'
  );

do $$
declare
  unclassified text;
begin
  select string_agg(
    format('%s | %s | الفئة: %s', m.kind, m.display_text, coalesce(c.label, 'غير معروفة')),
    E'\n' order by m.kind, m.raw_key
  )
  into unclassified
  from public.ticket_layer_map m
  left join public.ticket_categories c
    on c.id = coalesce(m.override_category_id, m.category_id)
  where m.responsibility_override = 'contractor'
    and coalesce(c.responsibility, 'none') not in ('contractor_elevators', 'contractor_safety');

  if unclassified is not null then
    raise exception 'تعذر تصنيف قيم المسؤول القديمة «مقاول» دون تخمين. راجع هذه النصوص ثم أعد الترحيل:% %',
      E'\n', unclassified;
  end if;
end;
$$;

update public.ticket_layer_map m
set responsibility_override = c.responsibility
from public.ticket_categories c
where c.id = coalesce(m.override_category_id, m.category_id)
  and c.responsibility in ('contractor_elevators', 'contractor_safety')
  and m.responsibility_override is distinct from c.responsibility;

alter table public.ticket_layer_map
  add constraint ticket_layer_map_responsibility_override_check
  check (responsibility_override in (
    'maintenance',
    'cleaning',
    'contractor_safety',
    'contractor_elevators'
  ));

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
      and p_responsibility_override not in ('maintenance', 'cleaning', 'contractor_safety', 'contractor_elevators')) then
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

revoke all on function public.save_ticket_layer_mapping(uuid, text, text, text, uuid, text) from public, anon;
grant execute on function public.save_ticket_layer_mapping(uuid, text, text, text, uuid, text) to authenticated;

do $$
declare
  unclassified text;
begin
  select string_agg(
    format('%s | %s | %s', m.kind, m.raw_key, m.display_text),
    E'\n' order by m.kind, m.raw_key
  )
  into unclassified
  from (
    select m.kind, m.raw_key, m.display_text
    from public.ticket_layer_map m
    left join public.ticket_categories c
      on c.id = coalesce(m.override_category_id, m.category_id)
    where (c.id is null or c.responsibility = 'none')
      and m.responsibility_override is null
    union
    select 'layer2', t.layer2_key, coalesce(min(t.layer2_raw), t.layer2_key)
    from public.tickets t
    where t.layer2_key is not null
      and btrim(t.layer2_key) <> ''
      and not exists (
        select 1 from public.ticket_layer_map m
        where m.kind = 'layer2' and m.raw_key = t.layer2_key
      )
    group by t.layer2_key
    union
    select 'layer3', t.layer3_key, coalesce(min(t.layer3_raw), t.layer3_key)
    from public.tickets t
    where t.layer3_key is not null
      and btrim(t.layer3_key) <> ''
      and not exists (
        select 1 from public.ticket_layer_map m
        where m.kind = 'layer3' and m.raw_key = t.layer3_key
      )
    group by t.layer3_key
  ) m;

  if unclassified is not null then
    raise notice 'نصوص تُركت دون تعيين مسؤول لأنها غير قابلة للتصنيف من بيانات الفئة الحالية:% %',
      E'\n', unclassified;
  end if;
end;
$$;

notify pgrst, 'reload schema';
