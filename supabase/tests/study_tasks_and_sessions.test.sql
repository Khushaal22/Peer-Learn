begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(27);

insert into auth.users (id)
values ('20000000-0000-4000-8000-000000000001'),
       ('20000000-0000-4000-8000-000000000002');

set local role authenticated;
set local "request.jwt.claim.sub" = '20000000-0000-4000-8000-000000000001';

select lives_ok(
    $$insert into public.study_tasks (title) values ('Read chapter 4')$$,
    'A signed-in user can create a task'
);

update public.study_tasks
set title = 'Review chapter 4'
where title = 'Read chapter 4';

select is(
    (select title from public.study_tasks),
    'Review chapter 4'::text,
    'The task owner can rename it'
);

select throws_ok(
    $$insert into public.study_tasks (title) values (E' \t ')$$,
    '23514', null, 'A blank title is rejected'
);

select throws_ok(
    $$insert into public.study_tasks (title) values (repeat('x', 161))$$,
    '23514', null, 'A title over 160 characters is rejected'
);

select throws_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000001',
        (select id from public.study_tasks), -1, 100, 'done'
    )$$,
    '23514', null, 'A negative duration is rejected'
);

select throws_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000001',
        (select id from public.study_tasks), 0, 0, 'done'
    )$$,
    '23514', null, 'A session requires some timer activity'
);

select throws_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000001',
        (select id from public.study_tasks), 100, 0, 'unknown'
    )$$,
    '23514', null, 'An unsupported outcome is rejected'
);

select throws_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000001',
        (select id from public.study_tasks), 100, 0,
        'carry_forward', repeat('x', 501)
    )$$,
    '23514', null, 'A resume note over 500 characters is rejected'
);

select throws_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000001',
        (select id from public.study_tasks), 100, 0, 'done', 'Page 38'
    )$$,
    '23514', null, 'A Done session cannot include a resume note'
);

select lives_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000001',
        (select id from public.study_tasks), 900000, 120000,
        'carry_forward', 'Start at page 38'
    )$$,
    'Carry forward records a session'
);

select results_eq(
    $$select focus_ms, break_ms, outcome, resume_note
      from public.study_sessions$$,
    $$values (900000, 120000, 'carry_forward'::text, 'Start at page 38'::text)$$,
    'History stores focus, breaks, outcome, and note'
);

select results_eq(
    $$select is_done, resume_note from public.study_tasks$$,
    $$values (false, 'Start at page 38'::text)$$,
    'Carry forward leaves the task open with its resume note'
);

select lives_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000002',
        (select id from public.study_tasks), 600000, 0, 'done'
    )$$,
    'The same task can be finished in a later session'
);

select results_eq(
    $$select is_done, resume_note from public.study_tasks$$,
    $$values (true, null::text)$$,
    'Done completes the task and clears its current resume note'
);

select results_eq(
    $$select focus_ms, outcome, resume_note
      from public.finish_study_session(
          '30000000-0000-4000-8000-000000000001',
          (select id from public.study_tasks), 1, 0, 'done'
      )$$,
    $$values (900000, 'carry_forward'::text, 'Start at page 38'::text)$$,
    'Reusing a session ID returns the originally saved result'
);

select is(
    (select count(*) from public.study_sessions),
    2::bigint,
    'Two finishes and a retry produce exactly two history rows'
);

select throws_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000003',
        (select id from public.study_tasks), 100, 0, 'done'
    )$$,
    'P0002', null, 'A completed task rejects a new session'
);

select set_config(
    'studyroom.test_task_id',
    (select id::text from public.study_tasks),
    true
);

set local "request.jwt.claim.sub" = '20000000-0000-4000-8000-000000000002';

select is_empty(
    'select * from public.study_tasks',
    'Another account cannot read the task'
);

select is_empty(
    'select * from public.study_sessions',
    'Another account cannot read the history'
);

with renamed as (
    update public.study_tasks set title = 'Changed' returning id
)
select is(count(*), 0::bigint, 'Another account cannot rename the task')
from renamed;

select throws_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000001',
        current_setting('studyroom.test_task_id')::uuid, 100, 0, 'done'
    )$$,
    '23503', null, 'Another account cannot finish the task or replay its session'
);

set local "request.jwt.claim.sub" = '20000000-0000-4000-8000-000000000001';

select throws_ok(
    $$insert into public.study_sessions
          (user_id, id, task_id, focus_ms, break_ms, outcome)
      values (
          auth.uid(), '30000000-0000-4000-8000-000000000003',
          (select id from public.study_tasks), 100, 0, 'done'
      )$$,
    '42501', null, 'Even the owner must use the finish function to record history'
);

select throws_ok(
    $$update public.study_sessions set focus_ms = 1$$,
    '42501', null, 'Saved history cannot be edited by the account'
);

update public.study_tasks set title = 'Renamed after studying';

select results_eq(
    $$select distinct task_title from public.study_sessions$$,
    $$values ('Review chapter 4'::text)$$,
    'Renaming a task preserves the title of each saved session'
);

reset role;
set local role anon;

select throws_ok(
    'select * from public.study_tasks',
    '42501', null, 'Guests cannot read account tasks'
);

select throws_ok(
    'select * from public.study_sessions',
    '42501', null, 'Guests cannot read account history'
);

select throws_ok(
    $$select public.finish_study_session(
        '30000000-0000-4000-8000-000000000003',
        current_setting('studyroom.test_task_id')::uuid, 100, 0, 'done'
    )$$,
    '42501', null, 'Guests cannot call the account finish function'
);

reset role;
select * from finish();
rollback;
