-- Existing pair membership and member_rename policies restrict writes to one's own row.
begin;
alter table public.members add column locale text check (locale in ('ko','ru'));
grant update(locale) on public.members to authenticated;
commit;
