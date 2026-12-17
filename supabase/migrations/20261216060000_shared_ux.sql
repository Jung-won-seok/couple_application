-- Author corrections never grant a change of owner, visibility or parent.
grant update(title,kind), delete on public.wishes to authenticated;
grant update(title,artist,url,reason), delete on public.songs to authenticated;
grant update(amount), delete on public.goal_entries to authenticated;
do $$
declare t text;
begin
  foreach t in array array['wishes','songs','goal_entries'] loop
    execute format('create policy author_edit on public.%I for update to authenticated
      using (author_id=(select auth.uid()) and couple_id=(select saitnal_private.my_couple()))
      with check (author_id=(select auth.uid()) and couple_id=(select saitnal_private.my_couple()))',t);
    execute format('create policy author_remove on public.%I for delete to authenticated
      using (author_id=(select auth.uid()) and couple_id=(select saitnal_private.my_couple()))',t);
  end loop;
end $$;

-- A private deletion should not even advance the shared poll counter.
drop trigger touch_space on public.wishes;
create trigger touch_space after insert or update on public.wishes
  for each row execute function saitnal_private.touch_space();
create trigger touch_public_wish after delete on public.wishes
  for each row when (not old.private) execute function saitnal_private.touch_space();

create table public.goal_changes (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null, goal_id uuid not null, entry_id uuid not null,
  author_id uuid not null, previous numeric(15,2) not null, replacement numeric(15,2),
  changed_at timestamptz not null default clock_timestamp(),
  foreign key(couple_id,goal_id) references public.goals(couple_id,id) on delete cascade
);
alter table public.goal_changes enable row level security;
revoke all on public.goal_changes from public,anon,authenticated;
grant select on public.goal_changes to authenticated;
create policy goal_history on public.goal_changes for select to authenticated
  using (couple_id=(select saitnal_private.my_couple()));
create function saitnal_private.log_goal_change() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists (select 1 from public.goals where id=old.goal_id and couple_id=old.couple_id) then
    insert into public.goal_changes(couple_id,goal_id,entry_id,author_id,previous,replacement)
    values(old.couple_id,old.goal_id,old.id,old.author_id,old.amount,new.amount);
  end if;
  return null;
end $$;
revoke all on function saitnal_private.log_goal_change() from public,anon,authenticated;
create trigger goal_history after update of amount or delete on public.goal_entries
  for each row execute function saitnal_private.log_goal_change();

-- Only an explicit invitation is visible. Never expose an answer or submission time.
create table public.quiz_invites (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_id uuid not null default auth.uid(),
  question text not null check (question ~ '^(guess|balance|talk)(0[1-9]|1[0-9]|20)$'
    or question in ('walk','photo','weekend','first','language','next')),
  unique(couple_id,question)
);
alter table public.quiz_invites enable row level security;
revoke all on public.quiz_invites from public,anon,authenticated;
grant select,insert(couple_id,question),delete on public.quiz_invites to authenticated;
create policy pair_invite on public.quiz_invites for select to authenticated
  using(couple_id=(select saitnal_private.my_couple()));
create policy send_invite on public.quiz_invites for insert to authenticated
  with check(couple_id=(select saitnal_private.my_couple()) and author_id=(select auth.uid()));
create policy dismiss_invite on public.quiz_invites for delete to authenticated
  using(couple_id=(select saitnal_private.my_couple()));
create trigger touch_space after insert or delete on public.quiz_invites
  for each row execute function saitnal_private.touch_space();

-- The invoker must pass both existing RLS checks. A failed review rolls back the visit.
create function public.save_visit_review(place_key uuid, seen_revision integer, visited date,
  stars integer, impression text, dish text) returns uuid language plpgsql security invoker
  set search_path='' as $$
declare room uuid; review_id uuid;
begin
  update public.places set visited_on=visited
    where id=place_key and revision=seen_revision and visited_on is null and visited is not null
    returning couple_id into room;
  if not found then raise exception 'visit changed' using errcode='40001'; end if;
  insert into public.place_reviews(couple_id,place_id,rating,body,menu)
    values(room,place_key,stars,impression,dish) returning id into review_id;
  return review_id;
end $$;
revoke all on function public.save_visit_review(uuid,integer,date,integer,text,text) from public,anon;
grant execute on function public.save_visit_review(uuid,integer,date,integer,text,text) to authenticated;

alter table public.couples add column shared_ux boolean not null default true;
