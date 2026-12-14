-- Realtime authorizes UPDATE delivery with the existing membership SELECT policy.
do $$
begin
    if not exists (select from pg_publication_tables where pubname = 'supabase_realtime'
        and schemaname = 'public' and tablename = 'study_rooms') then
        alter publication supabase_realtime add table public.study_rooms;
    end if;
end;
$$;
