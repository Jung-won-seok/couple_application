begin;

-- Saved places are independent from the historical snapshots in plans.stops.
-- In particular, archiving or renaming a place never updates a date or album.
create table public.places (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null references public.couples(id) on delete cascade,
  author_id uuid not null default auth.uid(),
  name text not null check (char_length(name) between 1 and 100 and name ~ '[^[:space:]]'),
  category text not null default '맛집'
    check (category in ('맛집','카페','디저트','술집','기타')),
  address text not null default '' check (char_length(address)<=240),
  menu text not null default '' check (char_length(menu)<=120),
  price text not null default '' check (char_length(price)<=60),
  memo text not null default '' check (char_length(memo)<=1000),
  naver_url text not null default '' check (char_length(naver_url)<=2048),
  lat double precision check (lat between -90 and 90),
  lng double precision check (lng between -180 and 180),
  visited_on date check (visited_on between date '0001-01-01' and (now() at time zone 'Asia/Seoul')::date),
  revisit boolean not null default false,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1,
  unique (couple_id,id),
  constraint places_location_pair check ((lat is null)=(lng is null)),
  constraint places_revisit_after_visit check (not revisit or visited_on is not null),
  -- Canonical links produced by lib/naver.ts. Schemes and general-purpose
  -- URLs remain outside this column. Existing plans.stops URLs are unchanged.
  constraint places_naver_link check (
    naver_url=''
    or naver_url ~ '^https://naver[.]me/[A-Za-z0-9_-]{4,64}$'
    or naver_url ~ (
      '^https://((m|pcmap)[.])?place[.]naver[.]com/' ||
      '(restaurant|place|cafe|attraction|accommodation|hotel)/[0-9]{1,20}' ||
      '(/(home|menu|photo|feed|information|review(/(visitor|ugc))?))?$'
    )
    or naver_url ~ '^https://map[.]naver[.]com/p[?]c=[A-Za-z0-9.,_-]{1,160}$'
    or (
      naver_url !~* '%(2f|5c|[01][0-9a-f]|7f)'
      and naver_url !~* '/search/([.]|%2e){1,2}(/|[?]|$)'
      and naver_url ~ (
        '^https://map[.]naver[.]com/((p|v5)/)?' ||
        '((entry/)?place/[0-9]{1,20}|search/([A-Za-z0-9_.-]|%[0-9A-Fa-f]{2})+(/place/[0-9]{1,20})?)' ||
        '([?](c=[A-Za-z0-9.,_-]{1,160}|lat=[0-9]{1,3}([.][0-9]{1,16})?&lng=[0-9]{1,3}([.][0-9]{1,16})?(&c=[A-Za-z0-9.,_-]{1,160})?))?$'
      )
    )
  )
);
create index places_archived_by_author on public.places(couple_id,author_id,archived_at desc)
  where archived_at is not null;

create table public.place_reviews (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null,
  place_id uuid not null,
  author_id uuid not null default auth.uid(),
  rating integer not null check (rating between 1 and 5),
  body text not null default '' check (char_length(body)<=300),
  menu text not null default '' check (char_length(menu)<=120),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1,
  unique (place_id,author_id),
  foreign key (couple_id,place_id) references public.places(couple_id,id) on delete restrict
);
create index place_reviews_by_couple on public.place_reviews(couple_id,id);

alter table public.places enable row level security;
alter table public.place_reviews enable row level security;
revoke all on public.places,public.place_reviews from public,anon,authenticated;
grant select on public.places,public.place_reviews to authenticated;
-- Insert-only identity columns. Timestamps, revisions and archive status are server-managed.
grant insert(id,couple_id,author_id,name,category,address,menu,price,memo,naver_url,lat,lng,visited_on,revisit),
      update(name,category,address,menu,price,memo,naver_url,lat,lng,visited_on,revisit)
  on public.places to authenticated;
grant insert(id,couple_id,place_id,author_id,rating,body,menu),update(rating,body,menu),delete
  on public.place_reviews to authenticated;

create policy places_read on public.places for select to authenticated
  using(couple_id=(select saitnal_private.my_couple()) and archived_at is null);
create policy places_create on public.places for insert to authenticated
  with check(couple_id=(select saitnal_private.my_couple()) and author_id=(select auth.uid()) and archived_at is null);
create policy places_edit on public.places for update to authenticated
  using(couple_id=(select saitnal_private.my_couple()) and archived_at is null)
  with check(couple_id=(select saitnal_private.my_couple()) and archived_at is null);

-- The restrictive policy applies to every review command, including a direct
-- request by ID. RLS on the parent hides reviews while the place is archived.
create policy reviews_visible_place on public.place_reviews as restrictive for all to authenticated
  using(couple_id=(select saitnal_private.my_couple()) and exists (
    select 1 from public.places p
      where p.id=place_reviews.place_id and p.couple_id=place_reviews.couple_id and p.visited_on is not null
  ));
create policy reviews_read on public.place_reviews for select to authenticated
  using(couple_id=(select saitnal_private.my_couple()));
create policy reviews_create on public.place_reviews for insert to authenticated
  with check(author_id=(select auth.uid()));
create policy reviews_edit on public.place_reviews for update to authenticated
  using(author_id=(select auth.uid())) with check(author_id=(select auth.uid()));
create policy reviews_delete on public.place_reviews for delete to authenticated
  using(author_id=(select auth.uid()));

-- Lock the active parent during a review write. A competing attempt to clear
-- the visit must either finish first or see the newly committed review.
create function saitnal_private.lock_review_place()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  perform 1 from public.places
    where id=new.place_id and couple_id=new.couple_id and visited_on is not null
      and archived_at is null for share;
  if not found then raise exception '방문일을 기록한 장소에만 후기를 남길 수 있어요.'; end if;
  return new;
end $$;
create trigger lock_review_place before insert or update on public.place_reviews
  for each row execute function saitnal_private.lock_review_place();

create function saitnal_private.check_visit_removal()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  if exists(select 1 from public.place_reviews where place_id=old.id and couple_id=old.couple_id) then
    raise exception '후기가 남아 있어요. 각자 작성한 후기를 먼저 삭제해 주세요.';
  end if;
  return new;
end $$;
create trigger check_visit_removal before update of visited_on on public.places
  for each row when (old.visited_on is not null and new.visited_on is null)
  execute function saitnal_private.check_visit_removal();

create function saitnal_private.bump_place_revision()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  new.revision:=old.revision+1;
  new.updated_at:=statement_timestamp();
  return new;
end $$;
create trigger place_revision before update on public.places
  for each row execute function saitnal_private.bump_place_revision();
create trigger review_revision before update on public.place_reviews
  for each row execute function saitnal_private.bump_place_revision();

-- One write updates both places_revision and (via couple_revision) revision.
-- Media metadata does not need to be fetched again for a map-only change.
alter table public.couples add column places_revision bigint not null default 0;
create function saitnal_private.touch_places()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  update public.couples set places_revision=places_revision+1
    where id=case when tg_op='DELETE' then old.couple_id else new.couple_id end;
  return null;
end $$;
create trigger touch_places after insert or update or delete on public.places
  for each row execute function saitnal_private.touch_places();
create trigger touch_places after insert or update or delete on public.place_reviews
  for each row execute function saitnal_private.touch_places();

-- Direct DELETE would discard another person's review. The author can instead
-- archive the place with an optimistic version check and restore it later.
create function saitnal_private.set_place_archived(target uuid, expected integer, hide boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.places p set archived_at=case when hide then statement_timestamp() else null end
    where p.id=target and p.revision=expected and (p.archived_at is null)=hide
      and p.couple_id=saitnal_private.my_couple() and p.author_id=auth.uid();
  return found;
end $$;
create function saitnal_private.own_archived_places()
returns setof public.places language sql stable security definer set search_path='' as $$
  select p.* from public.places p
    where p.couple_id=saitnal_private.my_couple() and p.author_id=auth.uid() and p.archived_at is not null
    order by p.archived_at desc,p.id
$$;
create function public.archive_place(place_id uuid, expected_revision integer)
returns boolean language sql security invoker set search_path='' as $$
  select saitnal_private.set_place_archived(place_id,expected_revision,true)
$$;
create function public.restore_place(place_id uuid, expected_revision integer)
returns boolean language sql security invoker set search_path='' as $$
  select saitnal_private.set_place_archived(place_id,expected_revision,false)
$$;
create function public.archived_places()
returns setof public.places language sql stable security invoker set search_path='' as $$
  select * from saitnal_private.own_archived_places()
$$;

revoke all on function saitnal_private.lock_review_place(),saitnal_private.check_visit_removal(),
  saitnal_private.bump_place_revision(),saitnal_private.touch_places() from public,anon,authenticated;
revoke all on function saitnal_private.set_place_archived(uuid,integer,boolean),
  saitnal_private.own_archived_places(),public.archive_place(uuid,integer),
  public.restore_place(uuid,integer),public.archived_places() from public,anon,authenticated;
grant execute on function saitnal_private.set_place_archived(uuid,integer,boolean),
  saitnal_private.own_archived_places(),public.archive_place(uuid,integer),
  public.restore_place(uuid,integer),public.archived_places() to authenticated;

commit;
