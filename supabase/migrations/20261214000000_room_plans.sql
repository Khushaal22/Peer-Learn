-- Persist a deadline, never a counter driven by a participant's browser.
alter table public.study_rooms
    add column revision integer not null default 0,
    add column duration_minutes integer not null default 25 check (duration_minutes between 1 and 180),
    add column remaining_ms integer not null default 1500000 check (remaining_ms between 0 and 10800000),
    add column ends_at timestamptz,
    add column weekdays integer[] not null default '{}' check (weekdays <@ array[1,2,3,4,5,6,7]),
    add column start_time time not null default '09:00' check (start_time < '24:00'),
    add column timezone text not null default 'UTC';

create function public.room_plan(
    p_room uuid, p_action text default 'read', p_revision integer default null,
    p_minutes integer default null, p_name text default null, p_days integer[] default null,
    p_time time default null, p_zone text default null
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    r public.study_rooms;
    stamp timestamptz;
    left_ms integer;
    upcoming timestamptz;
begin
    if p_action = 'read' then
        select * into r from public.study_rooms where id = p_room;
    else
        select * into r from public.study_rooms where id = p_room for update;
    end if;
    if r.id is null or not public.is_study_room_member(p_room) then
        raise exception 'Room unavailable' using errcode = 'P0002';
    end if;
    stamp := clock_timestamp();
    left_ms := case when r.ends_at is null then r.remaining_ms
        else greatest(0, ceil(extract(epoch from r.ends_at - stamp) * 1000))::integer end;

    if p_action is distinct from 'read' then
        if r.owner_id is distinct from auth.uid() then
            raise insufficient_privilege;
        end if;
        if r.revision is distinct from p_revision then
            raise exception 'Stale room version' using errcode = 'P0001';
        end if;
        case p_action
            when 'start' then
                if r.ends_at > stamp or left_ms = 0 then raise exception 'Reset or resume first'; end if;
                r.ends_at := stamp + left_ms * interval '1 millisecond';
            when 'pause' then
                if r.ends_at is null or left_ms = 0 then raise exception 'Timer is stopped'; end if;
                r.remaining_ms := left_ms;
                r.ends_at := null;
            when 'reset' then
                r.duration_minutes := coalesce(p_minutes, r.duration_minutes);
                r.remaining_ms := r.duration_minutes * 60000;
                r.ends_at := null;
            when 'schedule' then
                if cardinality(p_days) > 7 or not exists (
                    select from pg_catalog.pg_timezone_names where name = p_zone
                ) then raise check_violation; end if;
                r.weekdays := p_days;
                r.start_time := p_time;
                r.timezone := p_zone;
            when 'rename' then r.name := btrim(p_name);
            else raise check_violation;
        end case;
        update public.study_rooms set
            revision = revision + 1, name = r.name, duration_minutes = r.duration_minutes,
            remaining_ms = r.remaining_ms, ends_at = r.ends_at, weekdays = r.weekdays,
            start_time = r.start_time, timezone = r.timezone
        where id = p_room returning * into r;
    end if;

    if cardinality(r.weekdays) > 0 then
        select min((d + r.start_time) at time zone r.timezone) into upcoming
        from (select (stamp at time zone r.timezone)::date + i as d from generate_series(0,7) i) dates
        where extract(isodow from d) = any(r.weekdays)
          and (d + r.start_time) at time zone r.timezone > stamp;
    end if;
    return to_jsonb(r) || jsonb_build_object('server_time', stamp, 'next_at', upcoming);
end;
$$;

revoke all on function public.room_plan(uuid,text,integer,integer,text,integer[],time,text) from public, anon;
grant execute on function public.room_plan(uuid,text,integer,integer,text,integer[],time,text) to authenticated;

alter table public.study_tasks add column subject text
    check (length(subject) between 1 and 60 and subject ~ '[^[:space:]]');
grant insert(subject), update(subject) on public.study_tasks to authenticated;
alter table public.study_sessions add column subject text;

create or replace function public.snapshot_study_task_title()
returns trigger language plpgsql set search_path = ''
as $$
begin
    select t.title, t.subject into new.task_title, new.subject
    from public.study_tasks t where t.user_id = new.user_id and t.id = new.task_id;
    if not found then raise foreign_key_violation; end if;
    return new;
end;
$$;

create function public.subject_progress(p_monday date, p_zone text)
returns table(subject text, focus_ms bigint, break_ms bigint, sessions bigint, completed bigint)
language plpgsql stable security invoker set search_path = ''
as $$
begin
    if extract(isodow from p_monday) <> 1 or not exists (
        select from pg_catalog.pg_timezone_names where name = p_zone
    ) then raise check_violation; end if;
    return query
        select s.subject, sum(s.focus_ms)::bigint, sum(s.break_ms)::bigint, count(*),
            count(*) filter (where s.outcome = 'done')
        from public.study_sessions s
        where s.user_id = auth.uid()
          and s.finished_at >= (p_monday::timestamp at time zone p_zone)
          and s.finished_at < ((p_monday + 7)::timestamp at time zone p_zone)
        group by s.subject order by 2 desc, 1;
end;
$$;
revoke all on function public.subject_progress(date,text) from public, anon;
grant execute on function public.subject_progress(date,text) to authenticated;
notify pgrst, 'reload schema';
