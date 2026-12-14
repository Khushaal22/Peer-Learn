begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(12);
insert into auth.users (id) values
 ('50000000-0000-4000-8000-000000000001'),
 ('50000000-0000-4000-8000-000000000002');

set local role anon;
select throws_ok('select room_plan(null)', '42501', null, 'Guests cannot read timers');
set local role authenticated;
set local "request.jwt.claim.sub" = '50000000-0000-4000-8000-000000000001';
select set_config('test.room', id::text, true) from create_study_room('Study');
select is(room_plan(current_setting('test.room')::uuid)->>'revision','0','New room is idle');
select throws_ok($$update study_rooms set remaining_ms = 1$$, '42501', null, 'No direct timer edits');
select lives_ok($$select room_plan(current_setting('test.room')::uuid,'start',0)$$,'Owner starts timer');
select throws_ok($$select room_plan(current_setting('test.room')::uuid,'reset',0)$$,
 'P0001', null, 'Stale edits rejected');
select throws_ok($$select room_plan(current_setting('test.room')::uuid,'reset',1,181)$$,
 '23514', null, 'Duration bounded');
set local "request.jwt.claim.sub" = '50000000-0000-4000-8000-000000000002';
select throws_ok($$select room_plan(current_setting('test.room')::uuid)$$,
 'P0002', null, 'No access outside room');
set local "request.jwt.claim.sub" = '50000000-0000-4000-8000-000000000001';
insert into study_room_members(room_id,user_id) values
 (current_setting('test.room')::uuid, '50000000-0000-4000-8000-000000000002');
set local "request.jwt.claim.sub" = '50000000-0000-4000-8000-000000000002';
select is(room_plan(current_setting('test.room')::uuid)->>'revision','1','Member sees current timer');
select throws_ok($$select room_plan(current_setting('test.room')::uuid,'pause',1)$$,
 '42501', null, 'Member cannot pause');
reset role;
update study_rooms set ends_at = now() - interval '1 second'
where id = current_setting('test.room')::uuid;
set local role authenticated;
set local "request.jwt.claim.sub" = '50000000-0000-4000-8000-000000000001';
select throws_ok($$select room_plan(current_setting('test.room')::uuid,'start',1)$$,
 'P0001', null, 'Expired timers require a reset');
select is(room_plan(current_setting('test.room')::uuid,'reset',1,45)->>'remaining_ms',
 '2700000', 'Reuse a room after expiry with a different duration');
select is(room_plan(current_setting('test.room')::uuid,'reset',2)->>'duration_minutes',
 '45', 'Default reset keeps room settings');
select * from finish();
rollback;
