import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const A = "10000000-0000-4000-8000-000000000001",
  B = "10000000-0000-4000-8000-000000000002",
  C = "10000000-0000-4000-8000-000000000003";

async function database(t) {
  const db = new PGlite();
  t.after(() => db.close());
  const q = async (sql, args = []) => (await db.query(sql, args)).rows;
  const as = async (uid) => {
    await db.exec("reset role; set role authenticated");
    await q("select set_config('request.jwt.claim.sub',$1,false)", [uid]);
  };
  const migrate = async (filename) => {
    await db.exec("reset role");
    const path = new URL("../supabase/migrations/" + filename, import.meta.url);
    await db.exec(await readFile(path, "utf8"));
  };
  const setup = async (wonseok = A, yana = B) => {
    await db.exec("reset role; set role service_role");
    const [{ id }] = await q("select public.setup_saitnal_pair($1,$2) id", [wonseok, yana]);
    return id;
  };
  // Supabase provides roles, Auth identity and Storage, all application
  // tables, functions and policies come from the original and upgrade SQL.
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
  await migrate("20261213142000_saitnal.sql");
  const upgrade = () => migrate("20261214031210_private_pair.sql");
  return { db, q, as, migrate, upgrade, setup };
}

test("로그인 제한은 서버만 초기화하고, 아이디별로 15분에 다섯 번 적용된다", async (t) => {
  const { db, q } = await database(t);
  await db.exec(await readFile(new URL("../supabase/migrations/20261214061605_login_attempts.sql", import.meta.url), "utf8"));
  const token = "a".repeat(64);
  const call = async (succeeded = false, id = "wonseok", proof = token) =>
    (await q("select public.saitnal_login_attempt($1,$2,$3) ok", [id,proof,succeeded]))[0].ok;
  await db.exec("set role anon");
  assert.equal(await call(), false);
  await assert.rejects(q("select * from saitnal_login.attempts"));
  await assert.rejects(q("select public.setup_saitnal_login($1)", [token]));
  await db.exec("reset role; set role service_role");
  await q("select public.setup_saitnal_login($1)", [token]);
  await q("select public.setup_saitnal_login($1)", [token]);
  await assert.rejects(q("select public.setup_saitnal_login($1)", ["b".repeat(64)]));
  await db.exec("reset role; set role anon");
  for (let i = 0; i < 5; i++) assert.equal(await call(), true);
  assert.equal(await call(), false);
  assert.equal(await call(true,"wonseok","b".repeat(64)), false);
  assert.equal(await call(), false);
  assert.equal(await call(false,"yana"), true);
  await db.exec("reset role; set role authenticated");
  assert.equal(await call(true), true);
  await db.exec("reset role; set role anon");
  for (let i = 0; i < 5; i++) assert.equal(await call(), true);
  assert.equal(await call(), false);
  await db.exec("reset role; update saitnal_login.attempts set started_at = now() - interval '15 minutes'; set role anon");
  assert.equal(await call(), true);
});

test("두 계정의 접속 채널과 하루 한 번씩 재생되는 기념일", async (t) => {
  const { q, as, migrate, upgrade, setup } = await database(t);
  await upgrade();
  await migrate("20261214031718_welcome.sql");
  await setup();
  const topic = (user) => q("select set_config('test.topic',$1,false)", ["saitnal:" + user]);
  const publish = () => q("insert into realtime.messages(extension) values ('presence')");
  const read = () => q("select * from realtime.messages");
  const claim = async () => (await q("select public.claim_saitnal_event() ok"))[0].ok;
  await as(A);
  await topic(A);
  await publish();
  assert.ok(await claim());
  assert.equal(await claim(), false);
  await as(B);
  assert.equal((await read()).length, 1);
  await assert.rejects(publish());
  await topic(B);
  await publish();
  assert.ok(await claim());
  await topic(C);
  assert.deepEqual(await read(), []);
  await as(C);
  await assert.rejects(publish());
  assert.equal(await claim(), false);
  await topic(A);
  assert.deepEqual(await read(), []);
});

test("전용 계정만 공간을 초기화하고 각자 생일을 수정할 수 있다", async (t) => {
  const { db, q, as, upgrade, setup } = await database(t);
  await upgrade();
  await assert.rejects(setup(A, A));
  await assert.rejects(setup(A, "10000000-0000-4000-8000-000000000004"));
  assert.equal((await q("select * from public.couples")).length, 0);
  const room = await setup();
  assert.equal(await setup(), room);
  await assert.rejects(setup(B, A));
  await assert.rejects(setup(A, C));
  await db.exec("reset role; set role anon");
  await assert.rejects(q("select public.setup_saitnal_pair($1,$2)", [A, B]));
  await as(A);
  await assert.rejects(q("select public.setup_saitnal_pair($1,$2)", [A, B]));
  assert.deepEqual(await q("select nickname,slot from public.members order by slot"), [
    { nickname: "원석", slot: 1 },
    { nickname: "야나", slot: 2 },
  ]);
  assert.deepEqual(await q("select start_day::text from public.couples"), [
    { start_day: "2026-11-23" },
  ]);
  await q("select public.save_profile('원석',null,null,'2000-02-29',true)");
  await q("select public.save_profile('원석',null,null)");
  await as(B);
  assert.deepEqual(await q("select birthday::text from members where slot=1"), [
    { birthday: "2000-02-29" },
  ]);
  const edits = await q("update members set birthday=null where slot=1 returning user_id");
  assert.equal(edits.length, 0);
  await q("select public.save_profile('야나',null,null,'2001-04-15',true)");
  await assert.rejects(q("select public.save_profile('야나',null,null,'9999-01-01',true)"));
  await q("select public.save_profile('야나',null,null,null,true)");
  assert.deepEqual(await q("select birthday::text from members order by slot"), [
    { birthday: "2000-02-29" },
    { birthday: null },
  ]);
  await as(C);
  await assert.rejects(q("select public.save_profile('외부',null,null)"));
  await assert.rejects(q("select * from saitnal_private.pair"));
});

test("기존 커플의 좌석이 반대여도 작성자와 비공개 메모를 보존한다", async (t) => {
  const { q, as, upgrade, setup } = await database(t);
  await as(B);
  const [{ id }] = await q("select public.connect_space('야나','2026-11-23',null) id");
  const [{ invite_code }] = await q("select invite_code from couples");
  await q(
    "insert into wishes(couple_id,title,private,kind) values($1,'비밀',true,'깜짝 선물')",
    [id],
  );
  await as(A);
  await q("select public.connect_space('원석',null,$1)", [invite_code]);
  await as(C);
  await q("select public.connect_space('기존 사용자','2026-10-01',null)");
  await upgrade();
  await as(B);
  assert.equal((await q("select * from wishes")).length, 0);
  await assert.rejects(setup(B, C));
  assert.equal(await setup(), id);
  await as(A);
  assert.equal((await q("select * from wishes")).length, 0);
  await as(B);
  assert.deepEqual(await q("select author_id,title from wishes"), [{ author_id: B, title: "비밀" }]);
  assert.deepEqual(await q("select user_id from members order by slot"), [
    { user_id: A }, { user_id: B },
  ]);
  await as(C);
  assert.equal((await q("select * from members")).length, 0);
  assert.equal((await q("select * from couples")).length, 0);
});

test("두 계정의 데이트, 앨범, 접근 정책을 실제 PostgreSQL 엔진에서 검증", async (t) => {
  const { q, as, upgrade, setup } = await database(t);
  await upgrade();
  const id = await setup();
  await as(A);
  const [{ id: plan }] = await q(
    "insert into plans(couple_id,kind,title,category,stops) values($1,'date','대구 스케이트장','액티비티',$2) returning id",
    [id, JSON.stringify([{ name: "스케이트장" }])],
  );
  await as(B);
  assert.equal((await q("select count(*)::int n from plans"))[0].n, 1);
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
  await assert.rejects(q("select public.connect_space('C','2026-10-01',null)"));
  await assert.rejects(q("select public.renew_invite()"));
  await assert.rejects(q("select saitnal_private.connect_space('C','2026-10-01',null)"));
  await assert.rejects(q("select saitnal_private.renew_invite()"));
  for (const t of [
    "members",
    "couples",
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
});
