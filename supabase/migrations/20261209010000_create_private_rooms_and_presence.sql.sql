create table public.study_rooms (
    id uuid primary key default gen_random_uuid(),
    owner_id uuid not null references auth.users (id) on delete cascade,
    name text not null,
    created_at timestamptz not null default now(),

    constraint study_rooms_name_valid
        check (char_length(name) <= 80 and name ~ '[^[:space:]]')
);

create index study_rooms_owner_idx on public.study_rooms (owner_id);

create table public.study_room_members (
    room_id uuid not null references public.study_rooms (id) on delete cascade,
    user_id uuid not null references auth.users (id) on delete cascade,
    joined_at timestamptz not null default now(),
    last_seen_at timestamptz,

    primary key (room_id, user_id)
);

create index study_room_members_user_idx
    on public.study_room_members (user_id, room_id);

alter table public.study_rooms enable row level security;
alter table public.study_room_members enable row level security;

revoke all on table public.study_rooms, public.study_room_members
    from public, anon, authenticated;

grant select, delete on table public.study_rooms to authenticated;
grant select (room_id, user_id, joined_at), insert (room_id, user_id), delete
    on table public.study_room_members to authenticated;

-- Check only the caller's membership and avoid recursion in roster RLS.
create function public.is_study_room_member(p_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
    select exists (
        select 1
        from public.study_room_members as member
        where member.room_id = p_room_id
            and member.user_id = (select auth.uid())
    );
$$;

create policy "Members can read their study rooms"
    on public.study_rooms for select to authenticated
    using (public.is_study_room_member(id));

create policy "Owners can delete their study rooms"
    on public.study_rooms for delete to authenticated
    using (owner_id = (select auth.uid()));

create policy "Members can read their room roster"
    on public.study_room_members for select to authenticated
    using (public.is_study_room_member(room_id));

create policy "Owners can admit room members"
    on public.study_room_members for insert to authenticated
    with check (
        exists (
            select 1
            from public.study_rooms as room
            where room.id = study_room_members.room_id
                and room.owner_id = (select auth.uid())
                and room.owner_id <> study_room_members.user_id
        )
    );

create policy "Owners can remove members and members can leave"
    on public.study_room_members for delete to authenticated
    using (
        exists (
            select 1
            from public.study_rooms as room
            where room.id = study_room_members.room_id
                and room.owner_id <> study_room_members.user_id
                and (
                    room.owner_id = (select auth.uid())
                    or study_room_members.user_id = (select auth.uid())
                )
        )
    );

create function public.create_study_room(p_name text)
returns public.study_rooms
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    created_room public.study_rooms;
begin
    if caller_id is null then
        raise exception 'Sign-in required' using errcode = '42501';
    end if;

    insert into public.study_rooms (owner_id, name)
    values (caller_id, btrim(p_name))
    returning * into created_room;

    insert into public.study_room_members (room_id, user_id)
    values (created_room.id, caller_id);

    return created_room;
end;
$$;

create function public.publish_study_room_presence(p_room_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
    update public.study_room_members
    set last_seen_at = greatest(last_seen_at, statement_timestamp())
    where room_id = p_room_id and user_id = (select auth.uid());

    if not found then
        raise exception 'Room membership required' using errcode = '42501';
    end if;
end;
$$;

create function public.list_study_room_presence(p_room_id uuid)
returns table (user_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
    select member.user_id
    from public.study_room_members as member
    where member.room_id = p_room_id
        and member.last_seen_at > statement_timestamp() - interval '60 seconds'
        and public.is_study_room_member(p_room_id);
$$;

revoke all on function
    public.is_study_room_member(uuid),
    public.create_study_room(text),
    public.publish_study_room_presence(uuid),
    public.list_study_room_presence(uuid)
from public, anon, authenticated;

grant execute on function
    public.is_study_room_member(uuid),
    public.create_study_room(text),
    public.publish_study_room_presence(uuid),
    public.list_study_room_presence(uuid)
to authenticated;