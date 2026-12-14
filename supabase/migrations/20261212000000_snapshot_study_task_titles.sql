alter table public.study_sessions add column task_title text;

update public.study_sessions as session
set task_title = task.title
from public.study_tasks as task
where task.user_id = session.user_id and task.id = session.task_id;

alter table public.study_sessions alter column task_title set not null;

create function public.snapshot_study_task_title()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    select task.title into new.task_title
    from public.study_tasks as task
    where task.user_id = new.user_id and task.id = new.task_id;

    if not found then
        raise foreign_key_violation using message = 'Study task not found';
    end if;

    return new;
end;
$$;

revoke all on function public.snapshot_study_task_title() from public, anon, authenticated;

create trigger snapshot_study_task_title
before insert on public.study_sessions
for each row execute function public.snapshot_study_task_title();
