-- One-time, separately approved operation. Never include this file in migrations.
-- Inspect the intended room first in the private SQL editor.
-- select c.id, c.start_day from public.couples c
-- join saitnal_private.pair p on p.couple_id = c.id;
--
-- In a single transaction, supply the verified UUID only in the editor.
-- begin;
-- set local saitnal.confirmed_couple_id = '<confirmed UUID>';
-- <the DO statement below>
-- commit;
do $correction$
declare
  target uuid := nullif(current_setting('saitnal.confirmed_couple_id', true), '')::uuid;
begin
  if target is null then
    raise exception '수정할 커플 ID를 먼저 확인해 주세요.';
  end if;

  -- The existing couple_revision trigger also notifies both app sessions.
  update public.couples c
     set start_day = date '2026-11-22'
    from saitnal_private.pair p
    join public.members a on a.couple_id = p.couple_id and a.user_id = p.wonseok_id and a.slot = 1
    join public.members b on b.couple_id = p.couple_id and b.user_id = p.yana_id and b.slot = 2
   where c.id = target and c.id = p.couple_id and c.start_day = date '2026-11-23';
  if not found then
    raise exception '연결된 두 계정 또는 기존 시작일이 일치하지 않아 변경하지 않았어요.';
  end if;
end $correction$;
