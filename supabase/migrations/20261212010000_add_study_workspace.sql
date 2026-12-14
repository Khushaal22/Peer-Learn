alter table public.study_preferences
    add column workspace jsonb not null default '{}'::jsonb
    check (jsonb_typeof(workspace) = 'object' and octet_length(workspace::text) <= 8192);

grant update (workspace) on public.study_preferences to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('study-backgrounds', 'study-backgrounds', false, 26214400,
        array['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/webm']);

create policy "Users can read their own study backgrounds"
    on storage.objects for select to authenticated
    using (bucket_id = 'study-backgrounds'
        and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Users can add their own study backgrounds"
    on storage.objects for insert to authenticated
    with check (bucket_id = 'study-backgrounds'
        and (storage.foldername(name))[1] = (select auth.uid())::text);

create policy "Users can remove their own study backgrounds"
    on storage.objects for delete to authenticated
    using (bucket_id = 'study-backgrounds'
        and (storage.foldername(name))[1] = (select auth.uid())::text);
