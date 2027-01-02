-- Studying together in the 3D room: invite links, a shared scene, and a live
-- seat for each person who has the room open.

-- 1. What everyone in a room sees the same: lighting, weather and the radio.
--    (`scene` is already the flat page's backdrop, so this one is `mood`.)
--    `pulse` only changes so that Realtime tells the other members to look again.
alter table public.study_rooms
    add column mood jsonb not null default '{}'::jsonb
        constraint study_rooms_mood_valid
            check (jsonb_typeof(mood) = 'object' and pg_column_size(mood) <= 512),
    add column pulse bigint not null default 0;

-- 2. Invite links. Only reachable through the functions below, so a member
--    cannot read the code and an outsider cannot list rooms by guessing.
create table public.study_room_invites (
    room_id uuid primary key references public.study_rooms (id) on delete cascade,
    code text not null unique
        constraint study_room_invites_code_valid check (code ~ '^[a-f0-9]{20}$'),
    created_at timestamptz not null default now()
);

alter table public.study_room_invites enable row level security;
revoke all on table public.study_room_invites from public, anon, authenticated;

-- 3. Who has the room open right now, and what they chose to show.
create table public.study_room_seats (
    room_id uuid not null,
    user_id uuid not null,
    status text not null default 'here'
        constraint study_room_seats_status_valid check (status in ('here', 'break')),
    task text
        constraint study_room_seats_task_valid
            check (char_length(task) between 1 and 160 and task ~ '[^[:space:]]'),
    reaction text
        constraint study_room_seats_reaction_valid
            check (reaction in ('wave', 'nice', 'break', 'back')),
    reaction_at timestamptz,
    seen_at timestamptz not null default now(),

    primary key (room_id, user_id),
    -- leaving or being removed from the room clears the seat
    foreign key (room_id, user_id)
        references public.study_room_members (room_id, user_id) on delete cascade
);

alter table public.study_room_seats enable row level security;
revoke all on table public.study_room_seats from public, anon, authenticated;

-- A seat lasts 75 seconds without a check-in; the room page checks in every 25.
create function public.room_invite(p_room uuid, p_rotate boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
    room public.study_rooms;
    found_code text;
begin
    select * into room from public.study_rooms where id = p_room;
    if room.id is null or not public.is_study_room_member(p_room) then
        raise exception 'Room unavailable' using errcode = 'P0002';
    end if;
    if room.owner_id is distinct from auth.uid() then
        raise insufficient_privilege;
    end if;

    if p_rotate then
        delete from public.study_room_invites where room_id = p_room;
    end if;
    insert into public.study_room_invites (room_id, code)
    values (p_room, left(replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''), 20))
    on conflict (room_id) do nothing;

    select code into found_code from public.study_room_invites where room_id = p_room;
    return found_code;
end;
$$;

-- Twelve people fit in a room. Joining twice is not an error.
create function public.join_study_room(p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    target uuid;
begin
    if caller_id is null then
        raise exception 'Sign-in required' using errcode = '42501';
    end if;

    select room_id into target from public.study_room_invites where code = lower(btrim(p_code));
    if target is null then
        raise exception 'Invite not found' using errcode = 'P0002';
    end if;

    -- one joiner at a time per room, so the head count cannot be raced past
    perform 1 from public.study_rooms where id = target for update;
    if exists (select 1 from public.study_room_members where room_id = target and user_id = caller_id) then
        return target;
    end if;
    if (select count(*) from public.study_room_members where room_id = target) >= 12 then
        raise exception 'Room is full' using errcode = 'P0003';
    end if;

    insert into public.study_room_members (room_id, user_id) values (target, caller_id);
    update public.study_rooms set pulse = pulse + 1 where id = target;
    return target;
end;
$$;

create function public.room_together(p_room uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select jsonb_build_object(
        'room', jsonb_build_object('id', r.id, 'name', r.name, 'owner_id', r.owner_id),
        'mood', r.mood,
        'members', (select count(*) from public.study_room_members as m where m.room_id = r.id),
        'people', coalesce((
            select jsonb_agg(jsonb_build_object(
                'id', seat.user_id,
                'name', seat.name,
                'you', seat.user_id = (select auth.uid()),
                'host', seat.user_id = r.owner_id,
                'status', seat.status,
                'task', seat.task,
                'reaction', seat.reaction,
                'reaction_at', seat.reaction_at
            ) order by seat.joined_at, seat.user_id)
            from (
                select s.user_id, s.status, s.task, m.joined_at,
                    -- a reaction is only news for a few seconds
                    case when s.reaction_at > statement_timestamp() - interval '8 seconds' then s.reaction end as reaction,
                    case when s.reaction_at > statement_timestamp() - interval '8 seconds' then s.reaction_at end as reaction_at,
                    left(coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''),
                        'Study partner'), 80) as name
                from public.study_room_seats as s
                join public.study_room_members as m on m.room_id = s.room_id and m.user_id = s.user_id
                join auth.users as u on u.id = s.user_id
                where s.room_id = r.id
                    and s.seen_at > statement_timestamp() - interval '75 seconds'
            ) as seat
        ), '[]'::jsonb)
    )
    from public.study_rooms as r
    where r.id = p_room and public.is_study_room_member(p_room);
$$;

-- Sit down, stay, change what you show, react, or leave.
create function public.room_checkin(
    p_room uuid, p_status text default 'here', p_task text default null,
    p_reaction text default null, p_leave boolean default false
) returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    stamp timestamptz := statement_timestamp();
    seat public.study_room_seats;
    clean_task text := nullif(btrim(p_task), '');
    news boolean;
begin
    if caller_id is null or not public.is_study_room_member(p_room) then
        raise exception 'Room membership required' using errcode = '42501';
    end if;

    if p_leave then
        delete from public.study_room_seats where room_id = p_room and user_id = caller_id;
        if found then
            update public.study_rooms set pulse = pulse + 1 where id = p_room;
        end if;
        return;
    end if;

    if p_status is null or p_status not in ('here', 'break')
        or (p_reaction is not null and p_reaction not in ('wave', 'nice', 'break', 'back')) then
        raise check_violation using message = 'Unknown status or reaction';
    end if;

    select * into seat from public.study_room_seats where room_id = p_room and user_id = caller_id for update;

    -- at most one reaction every two seconds; a faster one is dropped, not an error
    if p_reaction is not null and seat.reaction_at > stamp - interval '2 seconds' then
        p_reaction := null;
    end if;

    news := seat.user_id is null
        or seat.seen_at <= stamp - interval '75 seconds'
        or seat.status is distinct from p_status
        or seat.task is distinct from clean_task
        or p_reaction is not null;

    insert into public.study_room_seats (room_id, user_id, status, task, reaction, reaction_at, seen_at)
    values (p_room, caller_id, p_status, clean_task, p_reaction,
        case when p_reaction is not null then stamp end, stamp)
    on conflict (room_id, user_id) do update set
        status = excluded.status,
        task = excluded.task,
        reaction = coalesce(excluded.reaction, public.study_room_seats.reaction),
        reaction_at = coalesce(excluded.reaction_at, public.study_room_seats.reaction_at),
        seen_at = excluded.seen_at;

    -- a plain "still here" tells nobody anything, so it wakes nobody
    if news then
        update public.study_rooms set pulse = pulse + 1 where id = p_room;
    end if;
end;
$$;

-- Someone leaving the room for good, or being removed, is news for those still in it.
create function public.pulse_room_on_member_leave()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.study_rooms set pulse = pulse + 1 where id = old.room_id;
    return null;
end;
$$;

revoke all on function public.pulse_room_on_member_leave() from public, anon, authenticated;

create trigger study_room_members_pulse
    after delete on public.study_room_members
    for each row execute function public.pulse_room_on_member_leave();

-- Any member may change the shared lighting, weather and radio.
create function public.set_room_mood(p_room uuid, p_mood jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    merged jsonb;
begin
    if not public.is_study_room_member(p_room) then
        raise exception 'Room unavailable' using errcode = 'P0002';
    end if;
    if jsonb_typeof(p_mood) is distinct from 'object'
        or exists (select 1 from jsonb_object_keys(p_mood) as k where k not in ('night', 'weather', 'fairy', 'station'))
        or (p_mood ? 'night' and jsonb_typeof(p_mood -> 'night') <> 'boolean')
        or (p_mood ? 'weather' and not coalesce((p_mood ->> 'weather') in ('clear', 'rain', 'snow'), false))
        or (p_mood ? 'fairy' and not coalesce((p_mood ->> 'fairy') in ('off', 'on', 'party'), false))
        or (p_mood ? 'station' and not (
            jsonb_typeof(p_mood -> 'station') = 'null'
            or (jsonb_typeof(p_mood -> 'station') = 'number' and (p_mood ->> 'station') in ('0', '1', '2', '3'))
        ))
    then
        raise check_violation using message = 'Unknown mood setting';
    end if;

    update public.study_rooms
    set mood = mood || p_mood, pulse = pulse + 1
    where id = p_room
    returning mood into merged;
    return merged;
end;
$$;

revoke all on function
    public.room_invite(uuid, boolean),
    public.join_study_room(text),
    public.room_together(uuid),
    public.room_checkin(uuid, text, text, text, boolean),
    public.set_room_mood(uuid, jsonb)
    from public, anon;

grant execute on function
    public.room_invite(uuid, boolean),
    public.join_study_room(text),
    public.room_together(uuid),
    public.room_checkin(uuid, text, text, text, boolean),
    public.set_room_mood(uuid, jsonb)
    to authenticated;
