begin;
create extension if not exists pgtap with schema extensions;
set local search_path = public, extensions;
select plan(22);
insert into auth.users (id, raw_user_meta_data) values
 ('60000000-0000-4000-8000-000000000001', '{"display_name":"Host"}'),
 ('60000000-0000-4000-8000-000000000002', '{"display_name":"  "}'),
 ('60000000-0000-4000-8000-000000000003', '{}');

set local role anon;
select throws_ok($$select join_study_room('00000000000000000000')$$, '42501', null, 'Guests cannot join');
select throws_ok($$select room_together(null)$$, '42501', null, 'Guests cannot look into rooms');

set local role authenticated;
set local "request.jwt.claim.sub" = '60000000-0000-4000-8000-000000000001';
select set_config('test.room', id::text, true) from create_study_room('Together');
select set_config('test.code', room_invite(current_setting('test.room')::uuid), true);
select matches(current_setting('test.code'), '^[a-f0-9]{20}$', 'Host gets an invite code');
select is(room_invite(current_setting('test.room')::uuid), current_setting('test.code'), 'The code is stable');
select throws_ok($$select * from study_room_invites$$, '42501', null, 'Invite codes cannot be read from the table');
select throws_ok($$select * from study_room_seats$$, '42501', null, 'Seats cannot be read from the table');
select throws_ok($$update study_rooms set mood = '{"night":true}'$$, '42501', null, 'No direct mood edits');

set local "request.jwt.claim.sub" = '60000000-0000-4000-8000-000000000002';
select is(room_together(current_setting('test.room')::uuid), null, 'Outsiders see nothing');
select throws_ok($$select room_checkin(current_setting('test.room')::uuid)$$, '42501', null, 'Outsiders cannot sit down');
select throws_ok($$select set_room_mood(current_setting('test.room')::uuid, '{"night":true}')$$, 'P0002', null, 'Outsiders cannot change the mood');
select throws_ok($$select join_study_room('ffffffffffffffffffff')$$, 'P0002', null, 'Unknown codes are refused');
select is(join_study_room(upper(current_setting('test.code'))), current_setting('test.room')::uuid, 'A code lets a person in');
select throws_ok($$select room_invite(current_setting('test.room')::uuid)$$, '42501', null, 'Members cannot read the code');
select throws_ok($$select room_invite(current_setting('test.room')::uuid, true)$$, '42501', null, 'Members cannot replace the code');

select lives_ok($$select room_checkin(current_setting('test.room')::uuid, 'break', '  Essay  ', 'wave')$$, 'Members sit down');
select is((room_together(current_setting('test.room')::uuid) -> 'people' -> 0)
    - 'reaction_at'::text - 'id'::text,
  '{"name":"Study partner","you":true,"host":false,"status":"break","task":"Essay","reaction":"wave"}'::jsonb,
  'A seat shows a stand-in name, status, trimmed task and reaction');
select throws_ok($$select room_checkin(current_setting('test.room')::uuid, 'asleep')$$, '23514', null, 'Unknown status refused');
select throws_ok($$select room_checkin(current_setting('test.room')::uuid, 'here', repeat('x', 161))$$, '23514', null, 'Long tasks refused');
select throws_ok($$select set_room_mood(current_setting('test.room')::uuid, '{"weather":"fog"}')$$, '23514', null, 'Unknown weather refused');
select is(set_room_mood(current_setting('test.room')::uuid, '{"night":true,"station":3}'),
  '{"night":true,"station":3}'::jsonb, 'Members set the mood');

-- the host replaces the link; the old code stops working
set local "request.jwt.claim.sub" = '60000000-0000-4000-8000-000000000001';
select isnt(room_invite(current_setting('test.room')::uuid, true), current_setting('test.code'), 'A new link replaces the old one');
set local "request.jwt.claim.sub" = '60000000-0000-4000-8000-000000000003';
select throws_ok($$select join_study_room(current_setting('test.code'))$$, 'P0002', null, 'The old link no longer works');

select * from finish();
rollback;
