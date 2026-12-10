create table public.study_tasks (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null default auth.uid()
        references auth.users (id) on delete cascade,
    title text not null,
    is_done boolean not null default false,
    resume_note text,
    created_at timestamptz not null default now(),

    constraint study_tasks_owner_and_id unique (user_id, id),
    constraint study_tasks_title_valid
        check (char_length(title) <= 160 and title ~ '[^[:space:]]')
);

create table public.study_sessions (
    user_id uuid not null references auth.users (id) on delete cascade,
    id uuid not null,
    task_id uuid not null,
    focus_ms integer not null,
    break_ms integer not null,
    outcome text not null,
    resume_note text,
    finished_at timestamptz not null default now(),

    primary key (user_id, id),
    constraint study_sessions_owned_task
        foreign key (user_id, task_id)
        references public.study_tasks (user_id, id),
    constraint study_sessions_duration_valid
        check (focus_ms >= 0 and break_ms >= 0
            and (focus_ms > 0 or break_ms > 0)),
    constraint study_sessions_outcome_valid
        check (outcome in ('done', 'carry_forward')),
    constraint study_sessions_note_valid
        check (resume_note is null or (
            outcome = 'carry_forward'
            and char_length(resume_note) <= 500
            and resume_note ~ '[^[:space:]]'
        ))
);

create index study_sessions_owner_finished_at_idx
    on public.study_sessions (user_id, finished_at desc, id);

alter table public.study_tasks enable row level security;
alter table public.study_sessions enable row level security;

revoke all on table public.study_tasks, public.study_sessions
    from public, anon, authenticated;

grant select on table public.study_tasks, public.study_sessions to authenticated;
grant insert (title), update (title) on table public.study_tasks to authenticated;

create policy "Users can read their study tasks"
    on public.study_tasks for select to authenticated
    using ((select auth.uid()) = user_id);

create policy "Users can create their study tasks"
    on public.study_tasks for insert to authenticated
    with check ((select auth.uid()) = user_id);

create policy "Users can rename their study tasks"
    on public.study_tasks for update to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);

create policy "Users can read their study sessions"
    on public.study_sessions for select to authenticated
    using ((select auth.uid()) = user_id);

create function public.finish_study_session(
    p_session_id uuid,
    p_task_id uuid,
    p_focus_ms integer,
    p_break_ms integer,
    p_outcome text,
    p_resume_note text default null
)
returns public.study_sessions
language plpgsql
security definer
set search_path = ''
as $$
declare
    caller_id uuid := auth.uid();
    saved_session public.study_sessions;
begin
    if caller_id is null then
        raise exception 'Sign-in required' using errcode = '42501';
    end if;

    select session.*
    into saved_session
    from public.study_sessions as session
    where session.user_id = caller_id and session.id = p_session_id;

    if found then
        return saved_session;
    end if;

    insert into public.study_sessions (
        user_id, id, task_id, focus_ms, break_ms, outcome, resume_note
    )
    values (
        caller_id, p_session_id, p_task_id, p_focus_ms, p_break_ms,
        p_outcome, p_resume_note
    )
    on conflict (user_id, id) do nothing
    returning * into saved_session;

    if not found then
        -- A concurrent request committed the same session first.
        select session.*
        into strict saved_session
        from public.study_sessions as session
        where session.user_id = caller_id and session.id = p_session_id;

        return saved_session;
    end if;

    update public.study_tasks
    set is_done = saved_session.outcome = 'done',
        resume_note = saved_session.resume_note
    where user_id = caller_id
        and id = saved_session.task_id
        and is_done = false;

    if not found then
        raise exception 'Task is already done' using errcode = 'P0002';
    end if;

    return saved_session;
end;
$$;

revoke all on function public.finish_study_session(
    uuid, uuid, integer, integer, text, text
) from public, anon, authenticated;

grant execute on function public.finish_study_session(
    uuid, uuid, integer, integer, text, text
) to authenticated;