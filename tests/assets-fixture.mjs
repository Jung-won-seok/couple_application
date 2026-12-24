import { PGlite } from "@electric-sql/pglite";
import { readdir, readFile } from "node:fs/promises";

export async function assetFixture(
  t,
  { beforeMigration, beforeUX, beforeCategories, fullHistory = false } = {},
) {
  const A = "10000000-0000-4000-8000-000000000001";
  const B = "10000000-0000-4000-8000-000000000002";
  const C = "10000000-0000-4000-8000-000000000003";
  const db = new PGlite();
  t.after(() => db.close());
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = async (uid) => {
    await db.exec("reset role; set role authenticated");
    await q("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
  };
  const service = async () => db.exec("reset role; set role service_role");
  // Supabase supplies these roles, schemas and identity helpers in hosted DBs.
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key);
    create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
    grant usage on schema auth to authenticated; create schema storage;
    create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
    create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated; grant select,insert,delete on storage.objects to authenticated;
    create schema realtime;
    create table realtime.messages(extension text);
    alter table realtime.messages enable row level security;
    create function realtime.topic() returns text language sql stable as $$select current_setting('test.topic',true)$$;
    grant usage on schema realtime to authenticated;
    grant select,insert on realtime.messages to authenticated;`);
  await q("insert into auth.users values($1),($2),($3)", [A, B, C]);
  const dir = new URL("../supabase/migrations/", import.meta.url);
  let room;
  for (const name of (await readdir(dir)).sort()) {
    if (
      !name.endsWith(".sql") ||
      (!fullHistory && name.endsWith("_quiz_expansion.sql")) ||
      (name.startsWith("20261216") &&
        !name.endsWith("_drive_cache.sql") &&
        !fullHistory)
    )
      continue;
    if(name.endsWith("_seen_plan.sql"))await beforeUX?.({db,q,as,service,room,A,B,C});
    if (name.endsWith("_plan_categories.sql"))
      await beforeCategories?.({ db, q, as, service, room, A, B, C });
    if (name.endsWith("_drive_cache.sql"))
      await beforeMigration?.({ db, q, as, service, room, A, B, C });
    await db.exec("reset role");
    await db.exec(await readFile(new URL(name, dir), "utf8"));
    if (name.endsWith("_private_pair.sql")) {
      await service();
      [{ id: room }] = await q("select public.setup_saitnal_pair($1,$2) id", [
        A,
        B,
      ]);
    }
  }
  const rpc = async (action, input = {}) => {
    await service();
    return (
      await q("select public.drive_assets($1,$2::jsonb) result", [
        action,
        JSON.stringify(input),
      ])
    )[0].result;
  };
  const attach = async (state) => {
    await as(state.owner);
    return (
      await q(
        "insert into media(id,couple_id,path,mime,day,file_size,thumbnail_path) values ($1,$2,$3,$4,current_date,$5,$6) returning *",
        [state.id, room, state.path, state.mime, state.size, state.thumbnail],
      )
    )[0];
  };
  return { db, q, as, service, rpc, room, A, B, C, attach };
}
