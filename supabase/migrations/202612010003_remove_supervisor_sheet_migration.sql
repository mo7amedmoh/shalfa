drop function if exists public.preview_school_supervisor_assignments(boolean);
drop function if exists public.create_school_supervisor_for_assignment(text, text, text, uuid, text);
drop function if exists public.normalise_supervisor_migration_name(text);

notify pgrst, 'reload schema';
