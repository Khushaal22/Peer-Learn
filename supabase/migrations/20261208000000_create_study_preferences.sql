create table public.study_preferences (
    user_id uuid primary key default auth.uid()
        references auth.users (id) on delete cascade,
    focus_minutes smallint not null default 25,
    short_break_minutes smallint not null default 5,
    long_break_minutes smallint not null default 15,
    theme text not null default 'system',
    sound_enabled boolean not null default true,

    constraint study_preferences_focus_minutes_range
        check (focus_minutes between 1 and 180),
    constraint study_preferences_short_break_minutes_range
        check (short_break_minutes between 1 and 60),
    constraint study_preferences_long_break_minutes_range
        check (long_break_minutes between 1 and 60),
    constraint study_preferences_theme_values
        check (theme in ('system', 'light', 'dark'))
);

alter table public.study_preferences enable row level security;

revoke all on table public.study_preferences from public, anon, authenticated;
grant select, insert on table public.study_preferences to authenticated;
grant update (focus_minutes, short_break_minutes, long_break_minutes, theme, sound_enabled)
    on table public.study_preferences to authenticated;

create policy "Users can read their study preferences"
    on public.study_preferences for select to authenticated
    using ((select auth.uid()) = user_id);

create policy "Users can create their study preferences"
    on public.study_preferences for insert to authenticated
    with check ((select auth.uid()) = user_id);

create policy "Users can update their study preferences"
    on public.study_preferences for update to authenticated
    using ((select auth.uid()) = user_id)
    with check ((select auth.uid()) = user_id);
