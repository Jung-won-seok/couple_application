begin;

-- Preserve the six original IDs and 01–20 series. The underscore namespace is
-- closed over the exact contiguous ranges shipped with this release.
create function saitnal_private.quiz_kind(q text) returns text
language sql immutable strict set search_path='' as $$
  select case
    when q in ('first','language','next') or q ~ '^talk(0[1-9]|1[0-9]|20|_(00[1-9]|0[1-9][0-9]|1[0-4][0-9]|150))$' then 'talk'
    when q ~ '^guess(0[1-9]|1[0-9]|20|_(00[1-9]|0[1-9][0-9]|1[0-4][0-9]|150))$' then 'guess'
    when q in ('walk','photo','weekend') or q ~ '^balance(0[1-9]|1[0-9]|20|_(00[1-9]|0[1-9][0-9]|1[0-9][0-9]|200))$' then 'balance'
    when q ~ '^who_(00[1-9]|0[1-9][0-9]|100)$' then 'who'
    else 'invalid' end
$$;
create function saitnal_private.quiz_sensitive(q text) returns boolean
language sql immutable strict set search_path='' as $$
  select q ~ '^(balance_0(8[1-9]|90)|(guess|talk)_0(5[3-9]|6[0-2]))$'
$$;
alter table public.answers drop constraint answers_quiz_format,
  add constraint answers_quiz_format check (
    case saitnal_private.quiz_kind(question)
      when 'guess' then body in ('a','b') and prediction is not null and prediction in ('a','b')
      when 'who' then prediction is null and body in ('member_1','member_2','both','neither')
      when 'balance' then prediction is null and (
        body in ('a','b')
        or (question='walk' and body in ('목적지 없이 산책','예약한 맛집부터'))
        or (question='photo' and body in ('함께 웃는 셀카','상대가 찍어준 사진'))
        or (question='weekend' and body in ('집에서 영화 보기','창가가 있는 카페')))
      when 'talk' then prediction is null and char_length(body)<=240
        and translate(body,chr(160)||chr(12288)||chr(65279),'') ~ '[^[:space:]]'
      else false end
  ) not valid;
alter table public.quiz_invites drop constraint quiz_invites_question_check,
  add constraint quiz_invites_question_check check (saitnal_private.quiz_kind(question)<>'invalid');

create table saitnal_private.quiz_consent (
  couple_id uuid not null references public.couples(id),
  member_id uuid not null references auth.users(id),
  allowed boolean not null default false,
  primary key(couple_id,member_id)
);
create table saitnal_private.quiz_cards(id text primary key check(saitnal_private.quiz_sensitive(id)), card jsonb not null);
create table saitnal_private.quiz_drafts (
  couple_id uuid not null references public.couples(id),
  member_id uuid not null references auth.users(id),
  question text not null check(saitnal_private.quiz_kind(question)='talk'),
  body text not null check(char_length(body)<=240),
  primary key(couple_id,member_id,question)
);
alter table saitnal_private.quiz_consent enable row level security;
alter table saitnal_private.quiz_cards enable row level security;
alter table saitnal_private.quiz_drafts enable row level security;
revoke all on saitnal_private.quiz_consent,saitnal_private.quiz_cards,saitnal_private.quiz_drafts from public,anon,authenticated;
-- Seed the protected cards separately, from the private editorial file.
create function saitnal_private.quiz_ready() returns boolean
language sql stable security definer set search_path='' as $$
  select count(*)=2 from saitnal_private.quiz_consent c
  join saitnal_private.pair p using(couple_id)
  where c.couple_id=saitnal_private.my_couple() and c.allowed and c.member_id in (p.wonseok_id,p.yana_id)
$$;
-- Restrictive gates compose with answers_read (own row or both), own_insert
-- and pair_invite. They never grant peer access or publish a first answer.
create policy answers_consent on public.answers as restrictive for all to authenticated
  using(not saitnal_private.quiz_sensitive(question) or (select saitnal_private.quiz_ready()))
  with check(not saitnal_private.quiz_sensitive(question) or (select saitnal_private.quiz_ready()));
create policy invite_consent on public.quiz_invites as restrictive for all to authenticated
  using(not saitnal_private.quiz_sensitive(question) or (select saitnal_private.quiz_ready()))
  with check(not saitnal_private.quiz_sensitive(question) or (select saitnal_private.quiz_ready()));

-- Serialize revocations and writes. Recheck with a fresh snapshot after the lock.
create function saitnal_private.check_quiz_write() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if saitnal_private.quiz_sensitive(new.question) then
    perform 1 from public.couples where id=new.couple_id for no key update;
    if new.couple_id is distinct from saitnal_private.my_couple() or not saitnal_private.quiz_ready() then
      raise insufficient_privilege;
    end if;
  end if;
  if tg_table_name='answers' then
    delete from saitnal_private.quiz_drafts where couple_id=new.couple_id and member_id=new.author_id and question=new.question;
  end if;
  return new;
end $$;
create trigger quiz_answer_guard before insert on public.answers for each row execute function saitnal_private.check_quiz_write();
create trigger quiz_invite_guard before insert on public.quiz_invites for each row execute function saitnal_private.check_quiz_write();

create function saitnal_private.quiz_access(op text, target text, entry text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare
  room uuid:=saitnal_private.my_couple();
  me uuid:=auth.uid();
  unlocked boolean;
  packet jsonb;
begin
  if room is null or me is null then raise insufficient_privilege; end if;
  if op in ('allow','withdraw') then
    perform 1 from public.couples where id=room for no key update;
    insert into saitnal_private.quiz_consent as current_choice(couple_id,member_id,allowed) values(room,me,op='allow')
      on conflict(couple_id,member_id) do update set allowed=excluded.allowed where current_choice.allowed<>excluded.allowed;
    if found then update public.couples set revision=revision+1 where id=room; end if;
  elsif op='draft' then
    if target is null or entry is null or saitnal_private.quiz_kind(target)<>'talk' then raise invalid_parameter_value; end if;
    perform 1 from public.couples where id=room for no key update;
    if saitnal_private.quiz_sensitive(target) and not saitnal_private.quiz_ready() then raise insufficient_privilege; end if;
    if not exists(select 1 from public.answers where couple_id=room and author_id=me and question=target) then
      insert into saitnal_private.quiz_drafts(couple_id,member_id,question,body) values(room,me,target,entry)
      on conflict(couple_id,member_id,question) do update set body=excluded.body;
    end if;
    return '{}'::jsonb;
  elsif op is null or op not in ('status','open','resume') then raise invalid_parameter_value;
  end if;
  unlocked:=saitnal_private.quiz_ready();
  packet:=jsonb_build_object('mine',exists(select 1 from saitnal_private.quiz_consent where couple_id=room and member_id=me and allowed),'ready',unlocked);
  if op='open' and unlocked then
    packet:=packet||jsonb_build_object('cards',(select jsonb_agg(card order by id) from saitnal_private.quiz_cards));
  end if;
  if op='resume' or (op='open' and unlocked) then
    packet:=packet||jsonb_build_object('drafts',(select coalesce(jsonb_object_agg(question,body),'{}'::jsonb)
      from saitnal_private.quiz_drafts where couple_id=room and member_id=me and body<>'' and saitnal_private.quiz_sensitive(question)=(op='open')));
  end if;
  return packet;
end $$;

-- Read shared records as the caller. The private function above only returns
-- this member's drafts and never selects a partner's answers.
create function public.quiz_access(op text, target text default null, entry text default null) returns jsonb
language plpgsql security invoker set search_path='' as $$
declare packet jsonb:=saitnal_private.quiz_access(op,target,entry);
begin
  if op='open' and packet ? 'cards' then
    packet:=packet||jsonb_build_object(
      'answers',(select coalesce(jsonb_agg(a),'[]'::jsonb) from public.answers a where saitnal_private.quiz_sensitive(a.question)),
      'invites',(select coalesce(jsonb_agg(i),'[]'::jsonb) from public.quiz_invites i where saitnal_private.quiz_sensitive(i.question)));
  end if;
  return packet;
end $$;
revoke execute on function saitnal_private.check_quiz_write(),saitnal_private.quiz_kind(text),saitnal_private.quiz_sensitive(text),saitnal_private.quiz_ready(),saitnal_private.quiz_access(text,text,text),public.quiz_access(text,text,text) from public,anon,authenticated;
grant execute on function saitnal_private.quiz_kind(text),saitnal_private.quiz_sensitive(text),saitnal_private.quiz_ready(),saitnal_private.quiz_access(text,text,text),public.quiz_access(text,text,text) to authenticated,service_role;
notify pgrst, 'reload schema';
commit;
