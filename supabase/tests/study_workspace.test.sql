begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(8);

insert into auth.users (id)
values ('70000000-0000-4000-8000-000000000001'), ('70000000-0000-4000-8000-000000000002');

select is(
    (select public from storage.buckets where id = 'study-backgrounds'),
    false, 'The workspace media bucket is private'
);

set local role authenticated;
set local "request.jwt.claim.sub" = '70000000-0000-4000-8000-000000000001';

insert into public.study_preferences default values;
select is((select workspace from public.study_preferences), '{}'::jsonb, 'Existing preference shape has safe workspace defaults');

select lives_ok(
    $$update public.study_preferences set workspace = '{"background":"library"}'$$,
    'A signed-in account can save workspace preferences'
);

select throws_ok(
    $$update public.study_preferences set workspace = '[]'$$,
    '23514', null, 'The workspace preference must be an object'
);

select lives_ok(
    $$insert into storage.objects (bucket_id, name)
      values ('study-backgrounds', '70000000-0000-4000-8000-000000000001/scene.jpg')$$,
    'The owner can create background metadata under their account prefix'
);

set local "request.jwt.claim.sub" = '70000000-0000-4000-8000-000000000002';

select is_empty('select workspace from public.study_preferences', 'Other accounts cannot see Workspace preferences');
select is_empty(
    $$select name from storage.objects where bucket_id = 'study-backgrounds'$$,
    'Other accounts cannot see background metadata'
);
select throws_ok(
    $$insert into storage.objects (bucket_id, name)
      values ('study-backgrounds', '70000000-0000-4000-8000-000000000001/other.jpg')$$,
    '42501', null, 'Other accounts cannot upload under another account prefix'
);

reset role;
select * from finish();
rollback;
