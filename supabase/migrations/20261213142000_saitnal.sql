begin;

create schema if not exists saitnal_private;
revoke all on schema saitnal_private from public;
grant usage on schema saitnal_private to authenticated;

create table public.couples (
  id uuid primary key default gen_random_uuid(),
  start_day date not null,
  revision bigint not null default 1,
  cover_path text check (cover_path is null or split_part(cover_path,'/',1)=id::text),
  invite_code text not null unique default replace(gen_random_uuid()::text,'-',''),
  invite_until timestamptz not null default (now()+interval '7 days')
);
create table public.members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  couple_id uuid not null references public.couples(id) on delete cascade,
  slot smallint not null check (slot in (1,2)),
  nickname text not null check (length(trim(nickname)) between 1 and 30),
  unique(couple_id, slot)
);
create function saitnal_private.my_couple() returns uuid
language sql stable security definer set search_path='' as $$
  select couple_id from public.members where user_id=(select auth.uid())
$$;

-- Only these transactional entry points can allocate either of the two seats.
create function saitnal_private.connect_space(nick text, since_day date, code text) returns uuid
language plpgsql security definer set search_path='' as $$
declare who uuid:=auth.uid(); room uuid; prior uuid; next_slot smallint;
begin
  if who is null or coalesce(length(trim(nick)),0) not between 1 and 30 then
    raise exception '닉네임을 1~30자로 입력해 주세요.';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(who::text,0));
  select couple_id into prior from public.members where user_id=who;
  if prior is not null then
    if code is null or exists(select 1 from public.couples where id=prior and invite_code=lower(trim(code))) then return prior; end if;
    raise exception '이미 다른 커플 공간에 연결되어 있어요.';
  end if;
  if code is null then
    if since_day is null or since_day>(now() at time zone 'Asia/Seoul')::date then raise exception '시작일을 확인해 주세요.'; end if;
    insert into public.couples(start_day) values (since_day) returning id into room;
    next_slot:=1;
  else
    select id into room from public.couples where invite_code=lower(trim(code)) and invite_until>now() for update;
    if room is null then raise exception '초대 코드가 잘못되었거나 만료됐어요.'; end if;
    select s::smallint into next_slot from generate_series(1,2) s where not exists
      (select 1 from public.members where couple_id=room and slot=s) order by s limit 1;
    if next_slot is null then raise exception '이미 두 사람이 연결된 공간이에요.'; end if;
  end if;
  insert into public.members(user_id,couple_id,slot,nickname) values(who,room,next_slot,trim(nick));
  return room;
end $$;
create function public.connect_space(nick text,since_day date default null,code text default null) returns uuid
language sql security invoker set search_path='' as $$ select saitnal_private.connect_space(nick,since_day,code) $$;

create function saitnal_private.renew_invite() returns text
language plpgsql security definer set search_path='' as $$
declare token text; room uuid:=saitnal_private.my_couple();
begin
  if room is null then raise exception '공간을 먼저 연결해 주세요.'; end if;
  update public.couples set invite_code=replace(gen_random_uuid()::text,'-',''),invite_until=now()+interval '7 days'
  where id=room returning invite_code into token;
  return token;
end $$;
create function public.renew_invite() returns text language sql security invoker set search_path=''
as $$ select saitnal_private.renew_invite() $$;

alter table public.members enable row level security;
alter table public.couples enable row level security;
revoke all on public.members,public.couples from public,anon,authenticated;
grant select on public.members,public.couples to authenticated;
grant update(nickname) on public.members to authenticated;
grant update(start_day,cover_path) on public.couples to authenticated;
create policy member_read on public.members for select to authenticated using(couple_id=(select saitnal_private.my_couple()));
create policy member_rename on public.members for update to authenticated using(user_id=(select auth.uid())) with check(user_id=(select auth.uid()));
create policy couple_read on public.couples for select to authenticated using(id=(select saitnal_private.my_couple()));
create policy couple_edit on public.couples for update to authenticated using(id=(select saitnal_private.my_couple())) with check(id=(select saitnal_private.my_couple()));

-- An undated date plan is a bucket item. Scheduling it retains its primary key.
create table public.plans (
  id uuid primary key default gen_random_uuid(), couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null default auth.uid(), created_at timestamptz not null default now(),
  kind text not null check(kind in ('date','personal','anniversary')),
  title text not null check(length(trim(title)) between 1 and 100),
  category text not null default '체험' check(category in ('맛집','카페','체험','액티비티','여행')),
  start_day date, end_day date, annual boolean not null default false,
  stops jsonb not null default '[]' check(jsonb_typeof(stops)='array'),
  memo text not null default '', revision integer not null default 1,
  unique(couple_id,id),
  check((start_day is null and end_day is null and kind='date') or (start_day is not null and end_day is not null and end_day>=start_day)),
  check(not annual or (kind='anniversary' and start_day=end_day))
);
create function saitnal_private.bump_revision() returns trigger language plpgsql set search_path='' as $$
begin new.revision:=old.revision+1; return new; end $$;
create trigger plan_revision before update on public.plans for each row execute function saitnal_private.bump_revision();
create trigger couple_revision before update on public.couples for each row execute function saitnal_private.bump_revision();

create table public.media (
  id uuid primary key default gen_random_uuid(), couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null default auth.uid(), created_at timestamptz not null default now(),
  plan_id uuid, path text unique not null, mime text not null check(mime like 'image/%' or mime like 'video/%'),
  day date not null, fourcut boolean not null default false, caption text not null default '',
  check(split_part(path,'/',1)=couple_id::text and split_part(path,'/',2)=author_id::text),
  foreign key(couple_id,plan_id) references public.plans(couple_id,id) on delete set null (plan_id)
);
create table public.moments (
  id uuid primary key default gen_random_uuid(), couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null default auth.uid(), plan_id uuid not null,
  body text not null check(length(trim(body)) between 1 and 240),
  unique(plan_id,author_id), foreign key(couple_id,plan_id) references public.plans(couple_id,id) on delete cascade
);
create table public.wishes (
  id uuid primary key default gen_random_uuid(), couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null default auth.uid(), title text not null check(length(trim(title)) between 1 and 160),
  private boolean not null default false, kind text not null check(kind in ('좋아하는 것','받고 싶은 선물','깜짝 선물'))
);
create table public.songs (
  id uuid primary key default gen_random_uuid(), couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null default auth.uid(), title text not null check(length(trim(title)) between 1 and 160),
  artist text not null, url text not null check(url ~* '^https?://'), reason text not null default ''
);
create table public.goals (
  id uuid primary key default gen_random_uuid(), couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null default auth.uid(), title text not null check(length(trim(title)) between 1 and 100),
  target numeric(15,2) not null check(target>0), unit text not null check(length(trim(unit)) between 1 and 12),
  unique(couple_id,id)
);
create table public.goal_entries (
  id uuid primary key default gen_random_uuid(), couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null default auth.uid(), goal_id uuid not null, amount numeric(15,2) not null check(amount>0),
  foreign key(couple_id,goal_id) references public.goals(couple_id,id) on delete cascade
);
create table public.answers (
  id uuid primary key default gen_random_uuid(), couple_id uuid not null references public.couples on delete cascade,
  author_id uuid not null default auth.uid(), question text not null, body text not null check(length(trim(body)) between 1 and 240),
  unique(couple_id,question,author_id)
);
create function saitnal_private.answered(q text) returns boolean language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.answers where couple_id=saitnal_private.my_couple() and author_id=(select auth.uid()) and question=q)
$$;

do $$
declare t text;
begin
  foreach t in array array['plans','media','moments','wishes','songs','goals','goal_entries','answers'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select,insert on public.%I to authenticated',t);
    execute format('create index on public.%I(couple_id)',t);
    execute format('create policy own_insert on public.%I for insert to authenticated with check(couple_id=(select saitnal_private.my_couple()) and author_id=(select auth.uid()))',t);
    if t not in ('answers','wishes') then
      execute format('create policy pair_read on public.%I for select to authenticated using(couple_id=(select saitnal_private.my_couple()))',t);
    end if;
  end loop;
end $$;
create policy wish_read on public.wishes for select to authenticated using(couple_id=(select saitnal_private.my_couple()) and (not private or author_id=(select auth.uid())));
create policy answers_read on public.answers for select to authenticated using(couple_id=(select saitnal_private.my_couple()) and (author_id=(select auth.uid()) or saitnal_private.answered(question)));
grant update(title,category,start_day,end_day,annual,stops,memo) on public.plans to authenticated;
grant delete on public.plans to authenticated;
create policy plan_edit on public.plans for update to authenticated using(couple_id=(select saitnal_private.my_couple())) with check(couple_id=(select saitnal_private.my_couple()));
create policy plan_delete on public.plans for delete to authenticated using(couple_id=(select saitnal_private.my_couple()));
grant update(plan_id,day,fourcut,caption) on public.media to authenticated;
create policy media_edit on public.media for update to authenticated using(couple_id=(select saitnal_private.my_couple())) with check(couple_id=(select saitnal_private.my_couple()));
grant update(body) on public.moments to authenticated;
create policy moment_edit on public.moments for update to authenticated using(author_id=(select auth.uid()) and couple_id=(select saitnal_private.my_couple())) with check(author_id=(select auth.uid()) and couple_id=(select saitnal_private.my_couple()));

-- Devices poll one revision. Private notes and unanswered questions do not
-- signal their existence to the other device.
create function saitnal_private.touch_space() returns trigger language plpgsql security definer set search_path='' as $$
declare room uuid;
begin
  if tg_op='DELETE' then room:=old.couple_id; else room:=new.couple_id; end if;
  if tg_table_name='wishes' then
    if new.private then return null; end if;
  elsif tg_table_name='answers' then
    -- Serialize simultaneous answers before checking whether the pair is ready.
    perform 1 from public.couples where id=room for no key update;
    if (select count(*) from public.answers where couple_id=room and question=new.question)<2 then return null; end if;
  end if;
  update public.couples set revision=revision+1 where id=room;
  return null;
end $$;
do $$ declare t text; begin
  foreach t in array array['members','plans','media','moments','wishes','songs','goals','goal_entries','answers'] loop
    execute format('create trigger touch_space after insert or update or delete on public.%I for each row execute function saitnal_private.touch_space()',t);
  end loop;
end $$;
create function public.save_profile(nick text,since_day date,photo_path text default null) returns void
language plpgsql security invoker set search_path='' as $$
declare room uuid:=saitnal_private.my_couple();
begin
  if room is null then raise exception '커플 공간에 먼저 연결해 주세요.'; end if;
  if since_day is not null and since_day>(now() at time zone 'Asia/Seoul')::date then raise exception '시작일을 확인해 주세요.'; end if;
  update public.members set nickname=trim(nick) where user_id=auth.uid() and nickname<>trim(nick);
  if since_day is not null or photo_path is not null then
    update public.couples set start_day=coalesce(since_day,start_day),cover_path=coalesce(photo_path,cover_path) where id=room;
  end if;
end $$;
revoke all on all functions in schema saitnal_private from public,anon;
grant execute on function saitnal_private.my_couple(),saitnal_private.connect_space(text,date,text),saitnal_private.renew_invite(),saitnal_private.answered(text) to authenticated;
revoke all on function public.connect_space(text,date,text),public.renew_invite(),public.save_profile(text,date,text) from public,anon;
grant execute on function public.connect_space(text,date,text),public.renew_invite(),public.save_profile(text,date,text) to authenticated;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('saitnal-media','saitnal-media',false,52428800,array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif','image/avif','video/mp4','video/quicktime','video/webm','video/x-m4v']);
create policy saitnal_files_read on storage.objects for select to authenticated using(
  bucket_id='saitnal-media' and split_part(name,'/',1)=(select saitnal_private.my_couple())::text
);
create policy saitnal_files_add on storage.objects for insert to authenticated with check(
  bucket_id='saitnal-media' and split_part(name,'/',1)=(select saitnal_private.my_couple())::text and split_part(name,'/',2)=(select auth.uid())::text
);
create policy saitnal_files_remove on storage.objects for delete to authenticated using(
  bucket_id='saitnal-media' and split_part(name,'/',1)=(select saitnal_private.my_couple())::text and split_part(name,'/',2)=(select auth.uid())::text
);
commit;
