-- The room_plan RPC already returns the full study_rooms row to members.
alter table public.study_rooms
  add column scene text check (scene in ('mountains','anime','city','cozy','rainy','library','nature')),
  add column ambience text check (ambience in ('rain','thunder','forest','ocean','cafe','noise','fire','lofi')),
  add column open_widgets text[] not null default '{quote}'
    check (open_widgets <@ array['timer','goals','stats','quote'] and cardinality(open_widgets) <= 4);

create function public.configure_room_desk(
  p_room uuid, p_revision integer, p_scene text, p_ambience text, p_widgets text[]
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_study_room_member(p_room) then
    raise exception 'Room unavailable' using errcode = 'P0002';
  end if;
  if not exists (select from public.study_rooms where id = p_room and owner_id = auth.uid()) then
    raise insufficient_privilege;
  end if;
  update public.study_rooms set scene = p_scene, ambience = p_ambience,
    open_widgets = p_widgets, revision = revision + 1
  where id = p_room and owner_id = auth.uid() and revision = p_revision;
  if not found then raise exception 'Stale room version'; end if;
  return public.room_plan(p_room);
end;
$$;
revoke all on function public.configure_room_desk(uuid,integer,text,text,text[]) from public, anon;
grant execute on function public.configure_room_desk(uuid,integer,text,text,text[]) to authenticated;
notify pgrst, 'reload schema';
