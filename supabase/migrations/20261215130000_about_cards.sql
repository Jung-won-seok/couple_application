begin;

-- A shared card is visible on the first save, independently of quiz answers
-- and private wishes. Only the server determines the author and the room.
create table public.about_cards (
  id uuid primary key default gen_random_uuid(),
  couple_id uuid not null default saitnal_private.my_couple() references public.couples(id) on delete cascade,
  author_id uuid not null default auth.uid() references public.members(user_id) on delete cascade,
  category text not null check (category in ('likes','discomfort','support','communication','food','culture','other')),
  source_lang text not null check (source_lang in ('ko','ru')),
  title text not null default '' check (char_length(title)<=100),
  body text not null check (char_length(body)<=1200 and
    translate(body, chr(160) || chr(12288) || chr(65279), '') ~ '[^[:space:]]'),
  translated_title text not null default '' check (char_length(translated_title)<=100),
  translated_body text not null default '' check (char_length(translated_body)<=1200),
  check ((translated_body='' and translated_title='') or
    translate(translated_body, chr(160) || chr(12288) || chr(65279), '') ~ '[^[:space:]]'),
  pinned boolean not null default false,
  revision integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index about_cards_by_room on public.about_cards(couple_id,id);
alter table public.about_cards enable row level security;
revoke all on public.about_cards from public,anon,authenticated;
grant select,delete,
  insert(id,category,source_lang,title,body,translated_title,translated_body,pinned),
  update(category,source_lang,title,body,translated_title,translated_body,pinned)
  on public.about_cards to authenticated;
create policy cards_read on public.about_cards for select to authenticated
  using (couple_id=(select saitnal_private.my_couple()));
create policy cards_create on public.about_cards for insert to authenticated
  with check (couple_id=(select saitnal_private.my_couple()) and author_id=(select auth.uid()));
create policy cards_edit on public.about_cards for update to authenticated
  using (couple_id=(select saitnal_private.my_couple()) and author_id=(select auth.uid()))
  with check (couple_id=(select saitnal_private.my_couple()) and author_id=(select auth.uid()));
create policy cards_delete on public.about_cards for delete to authenticated
  using (couple_id=(select saitnal_private.my_couple()) and author_id=(select auth.uid()));

create function saitnal_private.update_about_card()
returns trigger language plpgsql security invoker set search_path='' as $$
begin
  -- Even a partial API edit must never serve an old translation as current.
  if (new.body<>old.body or new.source_lang<>old.source_lang)
     and new.translated_body=old.translated_body then
    new.translated_body:='';
  end if;
  if new.translated_body='' or (
      (new.title<>old.title or new.source_lang<>old.source_lang)
      and new.translated_title=old.translated_title
  ) then
    new.translated_title:='';
  end if;
  new.revision:=old.revision+1;
  new.updated_at:=statement_timestamp();
  return new;
end $$;
revoke all on function saitnal_private.update_about_card() from public,anon,authenticated;
create trigger update_about_card before update on public.about_cards
  for each row execute function saitnal_private.update_about_card();
create trigger touch_space after insert or update or delete on public.about_cards
  for each row execute function saitnal_private.touch_space();

commit;
