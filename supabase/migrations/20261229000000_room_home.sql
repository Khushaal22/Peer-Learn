-- The room homepage: saved room settings, tasks you can tick and delete,
-- notes, focus sessions without a task, and who is studying right now.

-- 1. Room settings (lighting, weather, sounds, the task being timed).
alter table public.study_preferences
    add column room jsonb not null default '{}'::jsonb
    check (jsonb_typeof(room) = 'object' and octet_length(room::text) <= 4096);

grant update (room) on public.study_preferences to authenticated;

-- 2. Tasks: the room ticks, unticks and deletes them, and names them itself
--    so that a retried request cannot create the task twice.
grant insert (id), update (is_done) on table public.study_tasks to authenticated;
grant delete on table public.study_tasks to authenticated;

create policy "Users can delete their study tasks"
    on public.study_tasks for delete to authenticated
    using ((select auth.uid()) = user_id);

-- A session outlives its task: the title is already snapshotted on the session.
alter table public.study_sessions alter column task_id drop not null;
alter table public.study_sessions drop constraint study_sessions_owned_task;
alter table public.study_sessions add constraint study_sessions_owned_task
    foreign key (user_id, task_id)
    references public.study_tasks (user_id, id)
    on delete set null (task_id);

-- 3. A plain focus session, finished on the room's clock, with or without a task.
alter table public.study_sessions drop constraint study_sessions_outcome_valid;
alter table public.study_sessions add constraint study_sessions_outcome_valid
    check (outcome in ('done', 'carry_forward', 'focus'));

create or replace function public.snapshot_study_task_title()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.task_id is null then
        new.task_title := coalesce(nullif(btrim(new.task_title), ''), 'Focus session');
        new.subject := null;
        return new;
    end if;

    select t.title, t.subject into new.task_title, new.subject
    from public.study_tasks as t
    where t.user_id = new.user_id and t.id = new.task_id;

    if not found then
        raise foreign_key_violation using message = 'Study task not found';
    end if;

    return new;
end;
$$;

create function public.log_focus_session(
    p_session_id uuid,
    p_task_id uuid,
    p_focus_ms integer,
    p_finished_at timestamptz default null
)
returns public.study_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    saved public.study_sessions;
    owned_task uuid;
begin
    if caller_id is null then
        raise exception 'Sign-in required' using errcode = '42501';
    end if;

    if p_session_id is null or p_focus_ms is null
        or p_focus_ms < 60000 or p_focus_ms > 10800000 then
        raise check_violation using message = 'A focus session lasts 1 to 180 minutes';
    end if;

    select s.* into saved from public.study_sessions as s
    where s.user_id = caller_id and s.id = p_session_id;
    if found then
        return saved;
    end if;

    -- A task deleted while its countdown ran must not cost the session.
    select t.id into owned_task from public.study_tasks as t
    where t.user_id = caller_id and t.id = p_task_id;

    insert into public.study_sessions (
        user_id, id, task_id, task_title, focus_ms, break_ms, outcome, finished_at
    )
    values (
        caller_id, p_session_id, owned_task, 'Focus session', p_focus_ms, 0, 'focus',
        least(coalesce(p_finished_at, statement_timestamp()), statement_timestamp())
    )
    on conflict (user_id, id) do nothing
    returning * into saved;

    if not found then
        select s.* into strict saved from public.study_sessions as s
        where s.user_id = caller_id and s.id = p_session_id;
    end if;

    return saved;
end;
$$;

revoke all on function public.log_focus_session(uuid, uuid, integer, timestamptz)
    from public, anon, authenticated;
grant execute on function public.log_focus_session(uuid, uuid, integer, timestamptz)
    to authenticated;

-- 4. Notes, on a task or loose in the notebook.
create table public.study_notes (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid()
        references auth.users (id) on delete cascade,
    task_id uuid,
    body text not null,
    created_at timestamptz not null default now(),

    constraint study_notes_owned_task
        foreign key (user_id, task_id)
        references public.study_tasks (user_id, id) on delete cascade,
    constraint study_notes_body_valid
        check (char_length(body) <= 200 and body ~ '[^[:space:]]')
);

create index study_notes_owner_idx on public.study_notes (user_id, created_at, id);

alter table public.study_notes enable row level security;

revoke all on table public.study_notes from public, anon, authenticated;
grant select, delete on table public.study_notes to authenticated;
grant insert (id, task_id, body) on table public.study_notes to authenticated;

create policy "Users can read their study notes"
    on public.study_notes for select to authenticated
    using ((select auth.uid()) = user_id);

create policy "Users can write their study notes"
    on public.study_notes for insert to authenticated
    with check ((select auth.uid()) = user_id);

create policy "Users can delete their study notes"
    on public.study_notes for delete to authenticated
    using ((select auth.uid()) = user_id);

-- 5. Studying now. Rows are only reachable through the functions below:
--    everyone gets a head count, room-mates also get names.
create table public.study_presence (
    user_id uuid primary key references auth.users (id) on delete cascade,
    status text not null check (status in ('focus', 'break')),
    seen_at timestamptz not null default now()
);

alter table public.study_presence enable row level security;
revoke all on table public.study_presence from public, anon, authenticated;

create function public.publish_study_status(p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
begin
    if caller_id is null then
        raise exception 'Sign-in required' using errcode = '42501';
    end if;

    if p_status is null then
        delete from public.study_presence where user_id = caller_id;
    elsif p_status in ('focus', 'break') then
        insert into public.study_presence (user_id, status, seen_at)
        values (caller_id, p_status, statement_timestamp())
        on conflict (user_id) do update
            set status = excluded.status, seen_at = excluded.seen_at;
    else
        raise check_violation using message = 'Unknown study status';
    end if;
end;
$$;

-- Background tabs may only wake once a minute, so a status lives 150 seconds.
create function public.studying_count()
returns integer
language sql
stable
security definer
set search_path = ''
as $$
    select count(*)::integer
    from public.study_presence as p
    where p.status = 'focus'
        and p.seen_at > statement_timestamp() - interval '150 seconds';
$$;

create function public.studying_now()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select jsonb_build_object(
        'count', public.studying_count(),
        'people', coalesce((
            select jsonb_agg(jsonb_build_object('name', mate.name, 'status', mate.status)
                order by mate.name, mate.user_id)
            from (
                select p.user_id, p.status,
                    left(coalesce(nullif(btrim(u.raw_user_meta_data ->> 'display_name'), ''),
                        'Study partner'), 80) as name
                from public.study_presence as p
                join auth.users as u on u.id = p.user_id
                where p.seen_at > statement_timestamp() - interval '150 seconds'
                    and p.user_id <> (select auth.uid())
                    and exists (
                        select 1
                        from public.study_room_members as mine
                        join public.study_room_members as theirs
                            on theirs.room_id = mine.room_id
                        where mine.user_id = (select auth.uid())
                            and theirs.user_id = p.user_id
                    )
                order by p.seen_at desc
                limit 50
            ) as mate
        ), '[]'::jsonb)
    );
$$;

revoke all on function
    public.publish_study_status(text),
    public.studying_count(),
    public.studying_now()
from public, anon, authenticated;

grant execute on function public.studying_count() to anon, authenticated;
grant execute on function
    public.publish_study_status(text),
    public.studying_now()
to authenticated;
