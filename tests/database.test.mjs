import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

test("두 계정의 데이트, 앨범, 접근 정책을 실제 PostgreSQL 엔진에서 검증", async () => {
  const db = new PGlite();
  const A = "10000000-0000-4000-8000-000000000001",
    B = "10000000-0000-4000-8000-000000000002",
    C = "10000000-0000-4000-8000-000000000003";
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = async (uid) => {
    await db.exec("reset role; set role authenticated");
    await q("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
  };
  try {
    // Platform-provided roles, Auth identity and Storage catalog. All application
    // tables, functions and policies below come directly from the shipped migration.
    await db.exec(`create role anon; create role authenticated;
   create schema auth; create table auth.users(id uuid primary key);
   create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
   grant usage on schema auth to authenticated; create schema storage;
   create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
   create table storage.objects(id uuid default gen_random_uuid(),bucket_id text,name text);
   alter table storage.objects enable row level security;
   grant usage on schema storage to authenticated; grant select,insert,delete on storage.objects to authenticated;`);
    await q("insert into auth.users values($1),($2),($3)", [A, B, C]);
    const migration = await readFile(
      new URL(
        "../supabase/migrations/20261213142000_saitnal.sql",
        import.meta.url,
      ),
      "utf8",
    );
    await db.exec(migration);
    await as(A);
    const [{ id }] = await q(
      "select public.connect_space('A','2026-11-23',null) id",
    );
    const [{ invite_code: code }] = await q(
      "select invite_code from couples where id=$1",
      [id],
    );
    const [{ id: plan }] = await q(
      "insert into plans(couple_id,kind,title,category,stops) values($1,'date','대구 스케이트장','액티비티',$2) returning id",
      [id, JSON.stringify([{ name: "스케이트장" }])],
    );
    await as(B);
    assert.equal((await q("select count(*)::int n from plans"))[0].n, 0);
    await q("select public.connect_space('B',null,$1)", [code]);
    await q("select public.connect_space('B',null,$1)", [code]);
    await q(
      "update plans set start_day='2026-12-25',end_day='2026-12-25',stops=stops || $2::jsonb where id=$1 and revision=1",
      [plan, JSON.stringify([{ name: "카페" }])],
    );
    for (const uid of [A, B]) {
      await as(uid);
      const [shared] = await q(
        "select id,stops,revision from plans where start_day='2026-12-25'",
      );
      assert.equal(shared.id, plan);
      assert.equal(shared.revision, 2);
      assert.deepEqual(
        shared.stops.map((s) => s.name),
        ["스케이트장", "카페"],
      );
      assert.equal(
        (
          await q(
            "update plans set title='이전 수정' where id=$1 and revision=1 returning id",
            [plan],
          )
        ).length,
        0,
      );
      const path = id + "/" + uid + "/photo.jpg";
      await q(
        "insert into storage.objects(bucket_id,name) values('saitnal-media',$1)",
        [path],
      );
      await q(
        "insert into media(couple_id,plan_id,path,mime,day) values($1,$2,$3,'image/jpeg','2026-12-25')",
        [id, uid === A ? null : plan, path],
      );
      await q("insert into moments(couple_id,plan_id,body) values($1,$2,$3)", [
        id,
        plan,
        "오늘의 기억 " + uid.slice(-1),
      ]);
    }
    await q("update media set plan_id=$1 where plan_id is null", [plan]);
    assert.equal(
      (await q("select * from media where plan_id=$1", [plan])).length,
      2,
    );
    assert.equal((await q("select * from storage.objects")).length, 2);
    assert.equal(
      (await q("select * from moments where plan_id=$1", [plan])).length,
      2,
    );
    await as(A);
    await q(
      "insert into wishes(couple_id,title,private,kind) values($1,'비밀',true,'깜짝 선물'),($1,'선물',false,'받고 싶은 선물')",
      [id],
    );
    await q(
      "insert into answers(couple_id,question,body) values($1,'walk','산책')",
      [id],
    );
    await as(B);
    assert.equal((await q("select * from wishes")).length, 1);
    assert.equal((await q("select * from answers")).length, 0);
    await q(
      "insert into answers(couple_id,question,body) values($1,'walk','카페')",
      [id],
    );
    assert.equal((await q("select * from answers")).length, 2);
    await as(A);
    assert.equal((await q("select * from answers")).length, 2);
    const [{ id: goal }] = await q(
      "insert into goals(couple_id,title,target,unit) values($1,'저축',10000,'원') returning id",
      [id],
    );
    await q(
      "insert into goal_entries(couple_id,goal_id,amount) values($1,$2,3000)",
      [id, goal],
    );
    await as(B);
    await q(
      "insert into goal_entries(couple_id,goal_id,amount) values($1,$2,2000)",
      [id, goal],
    );
    assert.equal(
      Number((await q("select sum(amount) total from goal_entries"))[0].total),
      5000,
    );
    await as(C);
    await assert.rejects(q("select public.connect_space('C',null,$1)", [code]));
    await q("select public.connect_space('C','2026-10-01',null)");
    for (const t of [
      "plans",
      "media",
      "moments",
      "answers",
      "wishes",
      "goals",
      "goal_entries",
      "storage.objects",
    ])
      assert.equal((await q("select * from " + t)).length, 0, t);
    await assert.rejects(
      q("insert into plans(couple_id,kind,title) values($1,'date','외부')", [
        id,
      ]),
    );
    await as(A);
    await q("delete from plans where id=$1", [plan]);
    assert.equal(
      (await q("select * from media where plan_id is null")).length,
      2,
    );
    assert.equal((await q("select * from moments")).length, 0);
  } finally {
    await db.close();
  }
});
