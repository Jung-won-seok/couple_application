begin;

-- Keep historical free text and Korean labels byte for byte. NOT VALID skips
-- old rows only. New submissions are checked even through the REST table API.
alter table public.answers
  add column prediction text,
  add constraint answers_quiz_format check (
    case
      when question ~ '^guess(0[1-9]|1[0-9]|20)$' then
        body in ('a','b') and prediction is not null and prediction in ('a','b')
      when question ~ '^balance(0[1-9]|1[0-9]|20)$'
           or question in ('walk','photo','weekend') then
        prediction is null and (
          body in ('a','b')
          -- Support older clients until their PWA has updated.
          or (question = 'walk' and body in ('목적지 없이 산책','예약한 맛집부터'))
          or (question = 'photo' and body in ('함께 웃는 셀카','상대가 찍어준 사진'))
          or (question = 'weekend' and body in ('집에서 영화 보기','창가가 있는 카페'))
        )
      when question ~ '^talk(0[1-9]|1[0-9]|20)$'
           or question in ('first','language','next') then
        prediction is null and char_length(body) <= 240
        and translate(body, chr(160) || chr(12288) || chr(65279), '') ~ '[^[:space:]]'
      else false
    end
  ) not valid;

-- The existing own_insert and answers_read policies bind the pair and hide
-- even the presence of the other row until the caller has submitted.
-- Only the DB chooses IDs and the author. Keep one immutable row per player,
-- and the existing serialized touch_space trigger that signals the second row.
revoke insert on public.answers from authenticated;
grant insert(couple_id,question,body,prediction) on public.answers to authenticated;

-- Clients refresh on couples.revision, never on a raw answer event. Remove
-- explicit opt-ins from older deployments as well as staying out by default.
do $$
begin
  if exists (
    select 1 from pg_catalog.pg_publication_rel r
    join pg_catalog.pg_publication p on p.oid = r.prpubid
    where p.pubname = 'supabase_realtime' and r.prrelid = 'public.answers'::regclass
  ) then
    alter publication supabase_realtime drop table public.answers;
  end if;
end $$;

commit;
