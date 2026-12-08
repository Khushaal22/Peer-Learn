begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(9);

insert into auth.users (id)
values ('10000000-0000-4000-8000-000000000001'),
       ('10000000-0000-4000-8000-000000000002');

set local role authenticated;
set local "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000001';

select lives_ok(
    'insert into public.study_preferences default values',
    'A signed-in user can create their own preferences'
);

select results_eq(
    'select focus_minutes, short_break_minutes, long_break_minutes, theme, sound_enabled
       from public.study_preferences',
    $$values (25::smallint, 5::smallint, 15::smallint, 'system'::text, true)$$,
    'A new row gets the default timer settings'
);

update public.study_preferences set focus_minutes = 50;
select is(
    (select focus_minutes from public.study_preferences),
    50::smallint,
    'A signed-in user can update their preferences'
);

select throws_ok(
    'update public.study_preferences set focus_minutes = 0',
    '23514', null,
    'A focus duration below the minimum is rejected'
);

select throws_ok(
    $$update public.study_preferences set theme = 'unknown'$$,
    '23514', null,
    'An unsupported theme is rejected'
);

set local "request.jwt.claim.sub" = '10000000-0000-4000-8000-000000000002';

select is_empty(
    'select * from public.study_preferences',
    'Another account cannot read the first account preferences'
);

with updated as (
    update public.study_preferences set focus_minutes = 30 returning user_id
)
select is(
    count(*), 0::bigint,
    'Another account cannot update the first account preferences'
) from updated;

select throws_ok(
    $$insert into public.study_preferences (user_id)
      values ('10000000-0000-4000-8000-000000000001')$$,
    '42501', null,
    'An account cannot create preferences for another account'
);

reset role;
set local role anon;

select throws_ok(
    'select * from public.study_preferences',
    '42501', null,
    'Unauthenticated clients cannot access account preferences'
);

reset role;
select * from finish();
rollback;
