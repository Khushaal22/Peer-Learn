begin;

create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;

select plan(37);

insert into auth.users (id)
values ('40000000-0000-4000-8000-000000000001'),
       ('40000000-0000-4000-8000-000000000002'),
       ('40000000-0000-4000-8000-000000000003');

set local role anon;

select throws_ok(
    'select id from public.study_rooms',
    '42501', null, 'Guests cannot read rooms'
);

select throws_ok(
    $$select public.create_study_room('Guest room')$$,
    '42501', null, 'Guests cannot create rooms'
);

select throws_ok(
    'select * from public.list_study_room_presence(null)',
    '42501', null, 'Guests cannot read presence'
);

select throws_ok(
    'select public.publish_study_room_presence(null)',
    '42501', null, 'Guests cannot publish presence'
);

reset role;
set local role authenticated;
set local "request.jwt.claim.sub" = '40000000-0000-4000-8000-000000000001';

select throws_ok(
    $$select public.create_study_room(E' \t ')$$,
    '23514', null, 'A whitespace-only name is rejected'
);

select throws_ok(
    $$select public.create_study_room(repeat('x', 81))$$,
    '23514', null, 'A name over 80 characters is rejected'
);

select throws_ok(
    'select public.create_study_room(null)',
    '23502', null, 'A room requires a name'
);

select set_config('studyroom.test_room_id', room.id::text, true)
from public.create_study_room('  Database study  ') as room;

select results_eq(
    $$select name, owner_id from public.study_rooms
      where id = current_setting('studyroom.test_room_id')::uuid$$,
    $$values ('Database study'::text, auth.uid())$$,
    'Creating a room saves its name and derives ownership from the caller'
);

select results_eq(
    $$select user_id from public.study_room_members
      where room_id = current_setting('studyroom.test_room_id')::uuid$$,
    $$values (auth.uid())$$,
    'The owner is enrolled when the room is created'
);

select is_empty(
    $$select * from public.list_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    'Membership alone does not publish presence'
);

select lives_ok(
    $$select public.publish_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    'The owner can publish their heartbeat'
);

select results_eq(
    $$select * from public.list_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    $$values (auth.uid())$$,
    'The owner heartbeat appears in the active list'
);

select throws_ok(
    'update public.study_room_members set last_seen_at = now()',
    '42501', null, 'An account cannot set timestamps directly'
);

select throws_ok(
    'select last_seen_at from public.study_room_members',
    '42501', null, 'An account cannot read raw heartbeat timestamps'
);

select lives_ok(
    $$insert into public.study_room_members (room_id, user_id)
      values (current_setting('studyroom.test_room_id')::uuid,
              '40000000-0000-4000-8000-000000000002')$$,
    'The owner can admit an existing account'
);

select throws_ok(
    $$insert into public.study_room_members (room_id, user_id)
      values (current_setting('studyroom.test_room_id')::uuid,
              '40000000-0000-4000-8000-000000000002')$$,
    '23505', null, 'Duplicate membership is rejected'
);

select throws_ok(
    $$insert into public.study_room_members (room_id, user_id)
      values (current_setting('studyroom.test_room_id')::uuid,
              '40000000-0000-4000-8000-000000000099')$$,
    '23503', null, 'Admission requires an existing account'
);

select is_empty(
    $$delete from public.study_room_members
      where room_id = current_setting('studyroom.test_room_id')::uuid
        and user_id = auth.uid()
      returning user_id$$,
    'The owner cannot remove their own membership'
);

set local "request.jwt.claim.sub" = '40000000-0000-4000-8000-000000000003';

select is_empty(
    $$select id from public.study_rooms
      where id = current_setting('studyroom.test_room_id')::uuid$$,
    'An unrelated account cannot read a room by UUID'
);

select is_empty(
    $$select user_id from public.study_room_members
      where room_id = current_setting('studyroom.test_room_id')::uuid$$,
    'An unrelated account cannot read the roster'
);

select is_empty(
    $$select * from public.list_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    'An unrelated account cannot see the active owner'
);

select throws_ok(
    $$select public.publish_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    '42501', null, 'An unrelated account cannot publish presence'
);

select throws_ok(
    $$insert into public.study_room_members (room_id, user_id)
      values (current_setting('studyroom.test_room_id')::uuid, auth.uid())$$,
    '42501', null, 'Knowing a room UUID does not allow self-admission'
);

select set_config('studyroom.other_room_id', room.id::text, true)
from public.create_study_room('Separate room') as room;

set local "request.jwt.claim.sub" = '40000000-0000-4000-8000-000000000002';

select results_eq(
    $$select name from public.study_rooms
      where id in (current_setting('studyroom.test_room_id')::uuid,
                   current_setting('studyroom.other_room_id')::uuid)$$,
    $$values ('Database study'::text)$$,
    'An admitted account sees its room among the two fixture rooms'
);

select is(
    (select count(*) from public.study_room_members
     where room_id = current_setting('studyroom.test_room_id')::uuid),
    2::bigint, 'An admitted account can read its room roster'
);

select results_eq(
    $$select * from public.list_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    $$values ('40000000-0000-4000-8000-000000000001'::uuid)$$,
    'An admitted account can see another active member'
);

select lives_ok(
    $$select public.publish_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    'An admitted account can publish its own heartbeat'
);

select results_eq(
    $$select user_id from public.list_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      ) order by user_id$$,
    $$values ('40000000-0000-4000-8000-000000000001'::uuid),
             ('40000000-0000-4000-8000-000000000002'::uuid)$$,
    'The room lists each active account once'
);

select throws_ok(
    $$insert into public.study_room_members (room_id, user_id)
      values (current_setting('studyroom.test_room_id')::uuid,
              '40000000-0000-4000-8000-000000000003')$$,
    '42501', null, 'An ordinary member cannot admit another account'
);

select is_empty(
    $$delete from public.study_rooms
      where id = current_setting('studyroom.test_room_id')::uuid
      returning id$$,
    'An ordinary member cannot delete the room'
);

reset role;

-- Age the fixture without adding a delay to the suite.
update public.study_room_members
set last_seen_at = statement_timestamp() - interval '61 seconds'
where room_id = current_setting('studyroom.test_room_id')::uuid
    and user_id = '40000000-0000-4000-8000-000000000001';

set local role authenticated;

select results_eq(
    $$select * from public.list_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    $$values (auth.uid())$$,
    'An expired heartbeat disappears from the active list'
);

select results_eq(
    $$delete from public.study_room_members
      where room_id = current_setting('studyroom.test_room_id')::uuid
        and user_id = auth.uid()
      returning user_id$$,
    $$values (auth.uid())$$,
    'An ordinary member can leave'
);

set local "request.jwt.claim.sub" = '40000000-0000-4000-8000-000000000001';

select is_empty(
    $$select * from public.list_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    'Leaving clears the active membership heartbeat'
);

insert into public.study_room_members (room_id, user_id)
values (current_setting('studyroom.test_room_id')::uuid,
        '40000000-0000-4000-8000-000000000002');

select results_eq(
    $$delete from public.study_room_members
      where room_id = current_setting('studyroom.test_room_id')::uuid
        and user_id = '40000000-0000-4000-8000-000000000002'
      returning user_id$$,
    $$values ('40000000-0000-4000-8000-000000000002'::uuid)$$,
    'The owner can remove a member'
);

set local "request.jwt.claim.sub" = '40000000-0000-4000-8000-000000000002';

select throws_ok(
    $$select public.publish_study_room_presence(
          current_setting('studyroom.test_room_id')::uuid
      )$$,
    '42501', null, 'A removed member cannot publish presence'
);

select is_empty(
    $$select id from public.study_rooms
      where id = current_setting('studyroom.test_room_id')::uuid$$,
    'A removed member loses access to the room'
);

set local "request.jwt.claim.sub" = '40000000-0000-4000-8000-000000000001';

select results_eq(
    $$delete from public.study_rooms
      where id = current_setting('studyroom.test_room_id')::uuid
      returning id$$,
    $$values (current_setting('studyroom.test_room_id')::uuid)$$,
    'The owner can delete the room'
);

reset role;
select * from finish();
rollback;