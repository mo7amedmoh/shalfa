create or replace function public.ensure_unique_plan_display_name()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  candidate_name text;
  has_duplicate boolean;
begin
  perform pg_catalog.pg_advisory_xact_lock(726433291);

  if tg_table_name = 'plan_sections' then
    candidate_name := new.display_name;
  else
    candidate_name := new.name;
  end if;

  if public.normalise_plan_name(candidate_name) = '' then
    raise exception 'اسم القسم مطلوب.' using errcode = '23514';
  end if;

  if tg_table_name = 'plan_sections' then
    select exists (
      select 1
      from public.plan_sections section
      where section.key <> new.key
        and public.normalise_plan_name(section.display_name) = public.normalise_plan_name(candidate_name)
      union all
      select 1
      from public.custom_plan_types custom_type
      where public.normalise_plan_name(custom_type.name) = public.normalise_plan_name(candidate_name)
    ) into has_duplicate;
  else
    select exists (
      select 1
      from public.custom_plan_types custom_type
      where custom_type.id <> new.id
        and public.normalise_plan_name(custom_type.name) = public.normalise_plan_name(candidate_name)
      union all
      select 1
      from public.plan_sections section
      where public.normalise_plan_name(section.display_name) = public.normalise_plan_name(candidate_name)
    ) into has_duplicate;
  end if;

  if has_duplicate then
    raise exception 'يوجد قسم أو خطة مخصصة بهذا الاسم.' using errcode = '23505';
  end if;

  return new;
end;
$$;

revoke all on function public.ensure_unique_plan_display_name() from public, anon, authenticated;

drop trigger if exists plan_sections_unique_display_name on public.plan_sections;
create trigger plan_sections_unique_display_name
before insert or update of display_name on public.plan_sections
for each row execute function public.ensure_unique_plan_display_name();

drop trigger if exists custom_plan_types_unique_display_name on public.custom_plan_types;
create trigger custom_plan_types_unique_display_name
before insert or update of name on public.custom_plan_types
for each row execute function public.ensure_unique_plan_display_name();
