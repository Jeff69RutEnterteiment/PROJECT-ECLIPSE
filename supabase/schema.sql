-- PROJECT: ECLIPSE multiplayer rooms
-- Run once in Supabase SQL Editor. Enable Authentication -> Anonymous Sign-Ins first.

create table if not exists public.eclipse_rooms (
  id uuid primary key default gen_random_uuid(),
  room_code text not null unique,
  host_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
create table if not exists public.eclipse_room_players (
  room_id uuid not null references public.eclipse_rooms(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  player_name text not null default 'Исследователь',
  joined_at timestamptz not null default now(),
  primary key(room_id,user_id),
  unique(user_id)
);
alter table public.eclipse_rooms enable row level security;
alter table public.eclipse_room_players enable row level security;

drop policy if exists "Room members can read their room" on public.eclipse_rooms;
create policy "Room members can read their room" on public.eclipse_rooms for select to authenticated
using (exists(select 1 from public.eclipse_room_players p where p.room_id=id and p.user_id=auth.uid()));
drop policy if exists "Players can read room members" on public.eclipse_room_players;
create policy "Players can read room members" on public.eclipse_room_players for select to authenticated
using (exists(select 1 from public.eclipse_room_players own where own.room_id=eclipse_room_players.room_id and own.user_id=auth.uid()));

create or replace function public.create_eclipse_room(player_name text default 'Исследователь')
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); rid uuid; code text;
begin
 if uid is null then raise exception 'Нужна анонимная авторизация'; end if;
 delete from public.eclipse_room_players where user_id=uid;
 loop
  -- Use PostgreSQL's built-in UUID generator; no pgcrypto dependency.
  code:=upper(substr(replace(gen_random_uuid()::text,'-',''),1,6));
  exit when not exists(select 1 from public.eclipse_rooms where room_code=code);
 end loop;
 insert into public.eclipse_rooms(room_code,host_id) values(code,uid) returning id into rid;
 insert into public.eclipse_room_players(room_id,user_id,player_name)
 values(rid,uid,left(coalesce(nullif(trim(player_name),''),'Исследователь'),20));
 return jsonb_build_object('room_id',rid,'room_code',code);
end $$;

create or replace function public.join_eclipse_room(room_code text, player_name text default 'Исследователь')
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); rid uuid; n integer; code text:=upper(trim(room_code));
begin
 if uid is null then raise exception 'Нужна анонимная авторизация'; end if;
 select id into rid from public.eclipse_rooms where eclipse_rooms.room_code=code for update;
 if rid is null then raise exception 'Комната не найдена'; end if;
 delete from public.eclipse_room_players where user_id=uid;
 select count(*) into n from public.eclipse_room_players where room_id=rid;
 if n>=4 then raise exception 'Комната заполнена (максимум 4 игрока)'; end if;
 insert into public.eclipse_room_players(room_id,user_id,player_name)
 values(rid,uid,left(coalesce(nullif(trim(player_name),''),'Исследователь'),20));
 return jsonb_build_object('room_id',rid,'room_code',code);
end $$;

create or replace function public.leave_eclipse_room()
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare uid uuid:=auth.uid(); rid uuid;
begin
 if uid is null then return; end if;
 select room_id into rid from public.eclipse_room_players where user_id=uid limit 1;
 delete from public.eclipse_room_players where user_id=uid;
 if rid is not null then
  delete from public.eclipse_rooms r where r.id=rid and r.host_id=uid;
  if exists(select 1 from public.eclipse_rooms where id=rid) and not exists(select 1 from public.eclipse_room_players where room_id=rid) then
   delete from public.eclipse_rooms where id=rid;
  end if;
 end if;
end $$;

revoke all on function public.create_eclipse_room(text) from public;
revoke all on function public.join_eclipse_room(text,text) from public;
revoke all on function public.leave_eclipse_room() from public;
grant execute on function public.create_eclipse_room(text) to authenticated;
grant execute on function public.join_eclipse_room(text,text) to authenticated;
grant execute on function public.leave_eclipse_room() to authenticated;

-- Check membership through a SECURITY DEFINER helper to avoid recursive RLS
-- evaluation when realtime.messages policies inspect eclipse_room_players.
create or replace function public.is_eclipse_room_member(target_room_id uuid)
returns boolean
language sql
stable
security definer
set search_path=public,pg_temp
as $
  select exists (
    select 1
    from public.eclipse_room_players p
    where p.room_id=target_room_id
      and p.user_id=auth.uid()
  );
$;

revoke all on function public.is_eclipse_room_member(uuid) from public;
grant execute on function public.is_eclipse_room_member(uuid) to authenticated;

-- Private Realtime channels are accessible only to members of the matching room.
drop policy if exists "Eclipse room members can receive realtime" on realtime.messages;
create policy "Eclipse room members can receive realtime" on realtime.messages
for select to authenticated using (
  public.is_eclipse_room_member(split_part(realtime.topic(),':',2)::uuid)
);
drop policy if exists "Eclipse room members can send realtime" on realtime.messages;
create policy "Eclipse room members can send realtime" on realtime.messages
for insert to authenticated with check (
  public.is_eclipse_room_member(split_part(realtime.topic(),':',2)::uuid)
);
