import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import { checkQuiz } from "./quiz-database.mjs";
import { checkAboutCards } from "./aboutCards.database.mjs";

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

async function albumDatabase(t) {
  const env = await database(t);
  const { q, as, migrate, upgrade, setup } = env;
  await upgrade();
  await migrate("20261214031718_welcome.sql");
  await migrate("20261214061605_login_attempts.sql");
  const room = await setup();
  await as(A);
  const put = (path) =>
    q("insert into storage.objects(bucket_id,name) values ('saitnal-media',$1)", [path]);
  const remove = (path) =>
    q("delete from storage.objects where bucket_id='saitnal-media' and name=$1 returning name", [path]);
  const album = () => migrate("20261214080000_album.sql");
  return { ...env, room, put, remove, album };
}

test("기존 영상과 작성자 보존, 썸네일 생성권 만료 및 중복 방지, 공동 즐겨찾기", async (t) => {
  const { db, q, as, room, put, remove, album } = await albumDatabase(t);
  const path = `${room}/${A}/legacy clip.mov`;
  await put(path);
  const [before] = await q(
    `insert into media(couple_id,path,mime,day,caption)
     values($1,$2,'video/quicktime','2026-11-27','기존 영상') returning *`,
    [room, path],
  );
  const { id } = before;
  const thumb = `${room}/${A}/${id}.thumb.jpg`;
  await album();
  await as(B);
  assert.deepEqual(await q("select * from media"), [
    { ...before, favorite: false, width: null, height: null, file_size: null, thumbnail_path: null, duration: null },
  ]);
  const claim = async () =>
    (await q("select public.claim_media_thumbnail($1) token", [id]))[0].token;
  const release = async (token) =>
    (await q("select public.release_media_thumbnail($1,$2) released", [id, token]))[0].released;
  const revision = async () => (await q("select revision from couples"))[0].revision;
  const attach = (target) => q(
    "update media set thumbnail_path=$2, duration=1.75, width=1080, height=1920, file_size=4567 where id=$1",
    [id, target],
  );
  assert.equal(await claim(), null);
  await assert.rejects(put(thumb));
  await assert.rejects(attach(thumb));
  const initial = await revision();
  await q("update media set favorite=true where id=$1", [id]);
  await as(A);
  const favorited = await revision();
  assert.ok(favorited > initial);
  const first = await claim();
  assert.ok(first);
  assert.equal(await claim(), null);
  assert.equal(await release(C), false);
  await as(B);
  assert.equal(await release(first), false);
  await assert.rejects(q("select * from saitnal_private.thumbnail_leases"));
  await as(A);
  assert.equal(await release(first), true);
  const second = await claim();
  await db.exec("reset role; update saitnal_private.thumbnail_leases set expires_at=now()-interval '1 second'");
  await as(A);
  const third = await claim();
  assert.ok(second && third && second !== third);
  assert.equal(await release(second), false);
  assert.equal(await revision(), favorited);
  await assert.rejects(attach(thumb)); // Thumbnail has not been stored yet.
  await put(thumb);
  await assert.rejects(attach(path));
  await attach(thumb);
  assert.equal(await release(third), false);
  assert.equal(await claim(), null);
  assert.ok((await revision()) > favorited);
  await assert.rejects(q("update media set thumbnail_path=null"));
  await assert.rejects(q("update media set path=$1", [thumb]));
  assert.deepEqual(await remove(path), []);
  assert.deepEqual(await remove(thumb), []);
  await as(B);
  await assert.rejects(q("update media set duration=90"));
  assert.deepEqual(await q("select path,author_id,thumbnail_path,favorite,duration::text from media"), [
    { path, author_id: A, thumbnail_path: thumb, favorite: true, duration: "1.75" },
  ]);
  await as(C);
  assert.deepEqual(await q("select * from media"), []);
  assert.deepEqual(await q("select * from storage.objects"), []);
  assert.equal(await claim(), null);
  await db.exec("reset role; set role anon");
  await assert.rejects(claim());
  await assert.rejects(q("select * from media_cleanup"));
  await assert.rejects(q("delete from media"));
});

test("작성자만 일괄 삭제, 원본과 썸네일 정리 실패 후 재시도, 데이트와 소감 보존", async (t) => {
  const { q, as, room, put, remove, album } = await albumDatabase(t);
  await album();
  const [{ id: plan }] = await q(
    "insert into plans(couple_id,kind,title) values($1,'date','산책') returning id", [room],
  );
  await q("insert into moments(couple_id,plan_id,body) values($1,$2,'기억')", [room, plan]);
  const add = async (uid, video) => {
    await as(uid);
    const id = crypto.randomUUID();
    const path = `${room}/${uid}/${id}.${video ? "mp4" : "jpg"}`;
    const thumb = `${room}/${uid}/${id}.thumb.jpg`;
    await assert.rejects(put(thumb));
    await put(path);
    await put(thumb);
    await q(
      `insert into media(id,couple_id,path,mime,day,plan_id,fourcut,favorite,thumbnail_path)
       values($1,$2,$3,$4,current_date,$5,true,true,$6)`,
      [id, room, path, video ? "video/mp4" : "image/jpeg", plan, thumb],
    );
    return { id, path, thumb };
  };
  const video = await add(A, true);
  const photo = await add(A, false);
  const peer = await add(B, false);
  const del = () =>
    q("delete from media where id in ($1,$2,$3) returning id", [video.id, photo.id, peer.id]);
  const pending = () => q("select id,path,thumbnail_path from media_cleanup");
  const ack = () => q("delete from media_cleanup returning id");
  await assert.rejects(q(
    "insert into media_cleanup(id,couple_id,author_id,path) values($1,$2,$3,$4)",
    [video.id, room, B, video.path],
  ));
  assert.deepEqual(await q("delete from media where id=$1 returning id", [video.id]), []);
  assert.deepEqual(await remove(video.path), []);
  await as(C);
  assert.deepEqual(await del(), []);
  await as(A);
  assert.deepEqual(await remove(video.path), []);
  assert.deepEqual(await remove(video.thumb), []);
  await assert.rejects(q(
    "insert into media(couple_id,path,mime,day) values($1,$2,'image/jpeg',current_date)", [room, video.thumb],
  ));
  const cover = (value) => q("update couples set cover_path=$1", [value]);
  await cover(photo.path);
  await assert.rejects(del(), /프로필/);
  assert.equal((await q("select * from media")).length, 3);
  assert.deepEqual(await pending(), []);
  await cover(null);
  const [{ revision, media_revision }] = await q("select revision,media_revision from couples");
  assert.equal(media_revision, 3);
  await assert.rejects(q("update couples set media_revision=0"));
  assert.deepEqual((await del()).map((x) => x.id).sort(), [video.id, photo.id].sort());
  assert.deepEqual(await del(), []);
  assert.equal((await pending()).length, 2);
  assert.deepEqual(await ack(), []);
  await assert.rejects(cover(photo.path));
  await as(B);
  assert.deepEqual(await pending(), []);
  assert.deepEqual(await ack(), []);
  assert.deepEqual(await remove(video.thumb), []);
  assert.deepEqual(await q("select id from media"), [{ id: peer.id }]);
  assert.deepEqual(await q("select revision,media_revision from couples"), [
    { revision: revision + 1, media_revision: media_revision + 1 },
  ]);
  await q("update plans set memo='산책 준비' where id=$1", [plan]);
  assert.deepEqual(await q("select media_revision from couples"), [{ media_revision: media_revision + 1 }]);
  assert.deepEqual(await q("select id from plans"), [{ id: plan }]);
  assert.deepEqual(await q("select body from moments"), [{ body: "기억" }]);
  await as(A);
  await remove(photo.path);
  await remove(photo.thumb);
  await remove(video.path);
  assert.deepEqual(await ack(), [{ id: photo.id }]);
  assert.deepEqual(await pending(), [{ id: video.id, path: video.path, thumbnail_path: video.thumb }]);
  await assert.rejects(put(video.path)); // Can't revive an item with unfinished cleanup.
  assert.deepEqual(await remove(video.path), []);
  await remove(video.thumb);
  assert.deepEqual(await ack(), [{ id: video.id }]);
  await assert.rejects(put(video.thumb)); // A late thumbnail job cannot recreate a deleted file.
  const files = await q("select name from storage.objects");
  assert.deepEqual(files.map((x) => x.name).sort(), [peer.thumb, peer.path].sort());
});

test("중단된 등록은 자기 경로만 정리하고 다른 파일과 프로필을 보호한다", async (t) => {
  const { q, as, room, put, remove, album } = await albumDatabase(t);
  await album();
  const id = crypto.randomUUID();
  const path = `${room}/${A}/${id}.heic`;
  const thumb = `${room}/${A}/${id}.thumb.jpg`;
  const abandon = async (file = path) =>
    (await q("select public.queue_abandoned_upload($1,$2) ok", [id, file]))[0].ok;
  await put(path);
  await as(B);
  assert.equal(await abandon(), false);
  await as(C);
  assert.equal(await abandon(), false);
  await as(A);
  assert.equal(await abandon(`${room}/${A}/../${id}.heic`), false);
  assert.equal(await abandon(thumb), false);
  await q("update couples set cover_path=$1", [path]);
  assert.equal(await abandon(), false);
  assert.deepEqual(await remove(path), []);
  await q("update couples set cover_path=null");
  assert.equal(await abandon(), true);
  assert.equal(await abandon(), true);
  const register = () =>
    q("insert into media(id,couple_id,path,mime,day) values($1,$2,$3,'image/heic',current_date)", [id, room, path]);
  await assert.rejects(register());
  await assert.rejects(put(thumb));
  await remove(path);
  assert.deepEqual(await q("delete from media_cleanup returning id"), [{ id }]);
  await assert.rejects(register());
  await put(path);
  await register();
  assert.equal(await abandon(), false);
  await put(thumb);
  await q("delete from media where id=$1", [id]);
  assert.deepEqual(await q("select path,thumbnail_path from media_cleanup"), [{ path, thumbnail_path: thumb }]);
});

test("사진 1,000개와 영상 100개의 최근 추억, 페이지 경계 및 일괄 삭제 동기화", async (t) => {
  const { q, as, room, album } = await albumDatabase(t);
  await album();
  const prefix = `${room}/${A}/`;
  await q(
    `insert into storage.objects(bucket_id,name)
     select 'saitnal-media',$1 || i::text || case when i<=1000 then '.jpg' else '.mp4' end
     from generate_series(1,1100) i`, [prefix],
  );
  await q(
    `insert into media(couple_id,path,mime,day,created_at)
     select $1,name,case when name like '%.jpg' then 'image/jpeg' else 'video/mp4' end,
       current_date,now() + split_part(split_part(name,'/',3),'.',1)::int * interval '1 second'
     from storage.objects where bucket_id='saitnal-media'`, [room],
  );
  await as(B);
  const recent = () => q(
    "select path from media where couple_id=$1 order by created_at desc,id limit 4", [room],
  );
  const videos = (numbers) => numbers.map((i) => ({ path: prefix + i + ".mp4" }));
  assert.deepEqual(await recent(), videos([1100, 1099, 1098, 1097]));
  const ids = new Set();
  for (let offset = 0; offset < 1100; offset += 300) {
    const rows = await q(
      "select id from media where couple_id=$1 order by id limit 300 offset $2", [room, offset],
    );
    for (const row of rows) ids.add(row.id);
  }
  assert.equal(ids.size, 1100);
  await as(A);
  await q("delete from media where id in (select id from media order by created_at desc limit 40)");
  assert.equal((await q("select count(*)::int n from media_cleanup"))[0].n, 40);
  await as(B);
  assert.deepEqual(await q("select media_revision from couples"), [{ media_revision: 2 }]);
  assert.deepEqual(await recent(), videos([1060, 1059, 1058, 1057]));
});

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

const startDayMigration = "20261215043000_pair_start_day.sql";

test("전용 계정만 공간을 초기화하고 각자 생일을 수정할 수 있다", async (t) => {
  const { db, q, as, migrate, upgrade, setup } = await database(t);
  await upgrade();
  await migrate(startDayMigration);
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
    { start_day: "2026-11-22" },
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

test("신규 시작일 설정은 기존 공간을 보존하고 승인된 공간만 별도 SQL로 수정한다", async (t) => {
  const { db, q, as, migrate, upgrade, setup } = await database(t);
  await upgrade();
  const room = await setup();
  await as(A);
  const [plan] = await q(
    `insert into plans(couple_id,kind,title,category,start_day,end_day,annual)
       values ($1,'anniversary','직접 만든 기념일','여행','2026-11-23','2026-11-23',true)
       returning *`,
    [room],
  );
  const read = () => q("select start_day::text, revision from public.couples where id=$1", [room]);
  const [before] = await read();
  assert.equal(before.start_day, "2026-11-23");
  await migrate(startDayMigration);
  assert.equal(await setup(), room);
  assert.deepEqual(await read(), [before]);

  const sql = await readFile(new URL("../supabase/correct_pair_start_day.sql", import.meta.url), "utf8");
  const correct = (target) => db.transaction(async (tx) => {
    await tx.query("select set_config('saitnal.confirmed_couple_id',$1,true)", [target]);
    await tx.exec(sql);
  });
  await as(B);
  await assert.rejects(correct(room), /permission denied/);
  await db.exec("reset role");
  const [{ id: other }] = await q(
    "insert into public.couples(start_day) values ('2026-11-23') returning id",
  );
  await assert.rejects(db.exec(sql), /커플 ID/);
  await assert.rejects(correct(other), /일치하지/);
  assert.deepEqual(await read(), [before]);
  await correct(room);
  await assert.rejects(correct(room), /일치하지/);
  assert.deepEqual(await q("select start_day::text from public.couples where id=$1", [other]), [
    { start_day: "2026-11-23" },
  ]);
  for (const uid of [A, B]) {
    await as(uid);
    const [after] = await read();
    assert.equal(after.start_day, "2026-11-22");
    assert.equal(Number(after.revision), Number(before.revision) + 1);
    assert.deepEqual(await q("select * from public.plans"), [plan]);
  }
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

test("퀴즈 마이그레이션 · 기존 답변 보존, 양쪽 확정 전 제출 사실 비공개, 예측 검증", async t => {
  await checkQuiz(await linkedPlaces(t), A, B, C);
});

async function placeDatabase(t) {
  const env = await albumDatabase(t);
  await env.album();
  await env.as(A);
  const { q, room, migrate } = env;
  const install = () => migrate("20261214100000_places.sql");
  const revision = async () =>
    (await q("select revision,places_revision,media_revision from couples where id=$1", [room]))[0];
  const archive = async (id, version) =>
    (await q("select archive_place($1,$2) ok", [id, version]))[0].ok;
  const restore = async (id, version) =>
    (await q("select restore_place($1,$2) ok", [id, version]))[0].ok;
  const review = (place, rating = 4, body = "같이 또 오자") =>
    q(`insert into place_reviews(couple_id,place_id,rating,body,menu)
       values($1,$2,$3,$4,'대표 메뉴') returning id,author_id,revision`, [room, place, rating, body]);
  return { ...env, install, revision, archive, restore, review };
}

test("맛집 지도에서 좌표·분류·날짜·문자 수와 네이버 링크를 DB에서도 검증한다", async (t) => {
  const { q, as, room, install } = await placeDatabase(t);
  await install();
  await as(A);
  const [item] = await q("insert into places(couple_id,name) values($1,'대전 빵집') returning *", [room]);
  assert.equal(item.author_id, A);
  assert.equal(item.category, "맛집");
  assert.equal(item.lat, null);
  assert.equal(item.lng, null);
  assert.equal(item.visited_on, null);
  assert.equal(item.revisit, false);
  assert.equal(item.revision, 1);
  await assert.rejects(q("insert into places(id,couple_id,name) values($1,$2,'중복 요청')", [item.id, room]));
  await assert.rejects(q("insert into places(couple_id) values($1)", [room]));
  for (const field of [
    "name='  '", "name=repeat('가',101)", "category='여행'", "address=repeat('가',241)",
    "menu=repeat('가',121)", "price=repeat('가',61)", "memo=repeat('가',1001)",
    "lat=36", "lng=128", "lat=91,lng=0", "lat=0,lng=-181", "lat='NaN',lng=1",
    "revisit=true", "visited_on=(now() at time zone 'Asia/Seoul')::date+1",
  ]) {
    await assert.rejects(q("update places set " + field), { code: "23514" });
  }
  await q("update places set lat=-90,lng=180,category='카페'");
  const link = (url) => q("update places set naver_url=$1", [url]);
  for (const url of [
    "https://naver.me/Ax_7T3-4",
    "https://m.place.naver.com/restaurant/12345/home",
    "https://pcmap.place.naver.com/place/12345",
    "https://place.naver.com/cafe/12345/menu",
    "https://map.naver.com/p/entry/place/12345?c=15.00,0,0,0,dh",
    "https://map.naver.com/p/entry/place/111?lat=36.349&lng=127.38&c=15.00,0,0,0,dh",
    "https://map.naver.com/v5/search/%EB%8C%80%EA%B5%AC/place/13",
    "https://map.naver.com/p?c=127.38,36.35,15,0,0,0,dh",
    "",
  ]) await link(url);
  for (const url of [
    "http://map.naver.com/p/entry/place/12",
    "javascript:alert(1)", "nmap://place?name=test",
    "https://map.naver.com.example.org/p/entry/place/12",
    "https://user@map.naver.com/p/entry/place/12",
    "https://map.naver.com:8080/p/entry/place/12",
    "https://naver.me/abc-def?redirect=https://example.org",
    "https://map.naver.com/redirect",
    "https://map.naver.com/p/search/%2e%2e/place/12",
    "https://map.naver.com/p/search/%2F",
    "https://map.naver.com/p/search/%zz",
    "https://map.naver.com/p/search/" + "a".repeat(2048),
  ]) await assert.rejects(link(url), { code: "23514" });
});

test("두 사용자의 맛집 동기화, 선행 수정 충돌과 외부 계정 차단", async (t) => {
  const { q, as, db, room, install, revision, review, archive, restore } = await placeDatabase(t);
  await install();
  // A different, unbound couple can remain from before the private-pair migration.
  const [{ id: other }] = await q("insert into couples(start_day) values('2026-01-01') returning id");
  await q("insert into members(user_id,couple_id,slot,nickname) values($1,$2,1,'외부')", [C, other]);
  const [{ id: otherPlace }] = await q(
    "insert into places(couple_id,author_id,name,visited_on) values($1,$2,'별도 공간','2020-01-01') returning id",
    [other, C],
  );
  await as(A);
  const start = await revision();
  const [{ id }] = await q(
    "insert into places(couple_id,name,lat,lng) values($1,'대전 식당',36.35,127.38) returning id", [room],
  );
  await as(B);
  await q("insert into places(couple_id,name,category,lat,lng) values($1,'대구 카페','카페',35.87,128.60)", [room]);
  assert.deepEqual(await q("select name,author_id from places order by author_id"), [
    { name: "대전 식당", author_id: A }, { name: "대구 카페", author_id: B },
  ]);
  await assert.rejects(q("insert into places(couple_id,author_id,name) values($1,$2,'가짜')", [room, A]));
  await assert.rejects(q("insert into places(couple_id,name) values($1,'타 공간')", [other]));
  await assert.rejects(q("update places set author_id=$1", [B]));
  await assert.rejects(q("update places set couple_id=$1", [other]));
  await assert.rejects(q("update places set archived_at=now()"));
  await assert.rejects(q("update places set revision=1"));
  await assert.rejects(q("update couples set places_revision=0"));
  await assert.rejects(q("delete from places"));
  await assert.rejects(review(otherPlace));
  await assert.rejects(review(crypto.randomUUID()));
  assert.deepEqual(await q(
    "update places set memo='함께' where id=$1 and revision=1 returning revision,updated_at>=created_at as stamped",
    [id],
  ), [{ revision: 2, stamped: true }]);
  assert.equal(await archive(id, 2), false);
  await as(A);
  assert.deepEqual(await q("update places set memo='이전' where id=$1 and revision=1 returning id", [id]), []);
  assert.equal(await archive(id, 1), false);
  assert.deepEqual(await revision(), {
    revision: start.revision + 3, places_revision: 3, media_revision: start.media_revision,
  });
  await as(C);
  assert.deepEqual(await q("select id from places"), []);
  assert.deepEqual(await q("select id from place_reviews"), []);
  assert.deepEqual(await q("update places set name='타인' returning id"), []);
  await assert.rejects(q("insert into places(couple_id,name) values($1,'외부')", [room]));
  assert.equal(await archive(id, 2), false);
  assert.equal(await restore(id, 2), false);
  assert.deepEqual(await q("select * from archived_places()"), []);
  await db.exec("reset role; set role anon");
  await assert.rejects(q("select * from places"));
  await assert.rejects(q("select * from place_reviews"));
  await assert.rejects(q("select * from archived_places()"));
  await assert.rejects(archive(id, 2));
  await assert.rejects(restore(id, 2));
});

test("방문 후 각자의 후기, 작성자 보관과 복구, 과거 동선 및 앨범 보존", async (t) => {
  const { q, as, room, put, install, revision, review, archive, restore } = await placeDatabase(t);
  const oldStops = [{ name: "기존 장소", url: "https://example.org/old", day: "", time: "", memo: "" }];
  const [{ id: plan }] = await q(
    "insert into plans(couple_id,kind,title,stops) values($1,'date','지난 데이트',$2) returning id",
    [room, JSON.stringify(oldStops)],
  );
  const path = room + "/" + A + "/memory.jpg";
  await put(path);
  await q(
    "insert into media(couple_id,path,mime,plan_id,day) values($1,$2,'image/jpeg',$3,'2020-01-01')",
    [room, path, plan],
  );
  await install();
  await as(A);
  assert.deepEqual(await q("select stops from plans"), [{ stops: oldStops }]);
  const [{ id }] = await q("insert into places(couple_id,name) values($1,'방문 전') returning id", [room]);
  const snapshot = {
    name: "방문 전", place_id: id, lat: 36.35, lng: 127.38,
    url: "https://naver.me/Abcd", day: "", time: "", memo: "",
  };
  await q("update plans set stops=stops || $1::jsonb where id=$2", [JSON.stringify([snapshot]), plan]);
  await assert.rejects(review(id), /방문일/);
  await q("update places set visited_on='2020-01-01',revisit=true,name='방문 후' where id=$1", [id]);
  const start = await revision();
  await assert.rejects(review(id, 0));
  await assert.rejects(review(id, 6));
  await assert.rejects(review(id, 5, "별".repeat(301)));
  await assert.rejects(q(
    "insert into place_reviews(couple_id,place_id,rating,menu) values($1,$2,1,repeat('가',121))", [room, id],
  ));
  const [mine] = await review(id);
  await assert.rejects(review(id), { code: "23505" });
  await as(B);
  await assert.rejects(q(
    "insert into place_reviews(couple_id,place_id,author_id,rating) values($1,$2,$3,5)", [room, id, A],
  ));
  assert.deepEqual(await q("update place_reviews set body='상대방' where id=$1 returning id", [mine.id]), []);
  assert.deepEqual(await q("delete from place_reviews where id=$1 returning id", [mine.id]), []);
  const [peer] = await review(id, 5, "좋았어");
  await assert.rejects(q("update place_reviews set author_id=$1", [A]));
  await assert.rejects(q("update place_reviews set place_id=$1", [crypto.randomUUID()]));
  assert.deepEqual(await q(
    "update place_reviews set rating=4 where id=$1 and revision=1 returning revision", [peer.id],
  ), [{ revision: 2 }]);
  assert.deepEqual(await q("delete from place_reviews where id=$1 and revision=1 returning id", [peer.id]), []);
  assert.equal((await revision()).places_revision, start.places_revision + 3);
  await as(C);
  assert.deepEqual(await q("select id from place_reviews where place_id=$1", [id]), []);
  assert.deepEqual(await q("update place_reviews set body='외부' where id=$1 returning id", [mine.id]), []);
  assert.deepEqual(await q("delete from place_reviews where id=$1 returning id", [peer.id]), []);
  await assert.rejects(review(id));
  await as(A);
  await assert.rejects(q("update places set visited_on=null,revisit=false"), /후기/);
  assert.equal(await archive(id, 2), true);
  assert.deepEqual(await q("select id from places"), []);
  assert.deepEqual(await q("select id from place_reviews"), []);
  assert.deepEqual(await q("select id,revision from archived_places()"), [{ id, revision: 3 }]);
  await as(B);
  assert.deepEqual(await q("select id from archived_places()"), []);
  assert.deepEqual(await q("update place_reviews set rating=1 returning id"), []);
  assert.deepEqual(await q("delete from place_reviews returning id"), []);
  await assert.rejects(review(id));
  assert.equal(await restore(id, 3), false);
  await as(A);
  assert.equal(await restore(id, 2), false);
  assert.equal(await restore(id, 3), true);
  assert.deepEqual(await q("select id,revision from places"), [{ id, revision: 4 }]);
  assert.deepEqual(await q("select author_id from place_reviews order by author_id"), [{ author_id: A }, { author_id: B }]);
  await q("delete from place_reviews where id=$1", [mine.id]);
  await assert.rejects(q("update places set visited_on=null,revisit=false"), /후기/);
  await as(B);
  await q("delete from place_reviews where id=$1", [peer.id]);
  await q("update places set visited_on=null,revisit=false");
  assert.deepEqual(await q("select stops from plans"), [{ stops: [...oldStops, snapshot] }]);
  assert.deepEqual(await q("select plan_id,path from media"), [{ plan_id: plan, path }]);
  assert.equal((await revision()).media_revision, start.media_revision);
});

async function linkedPlaces(t) {
  const env = await placeDatabase(t);
  const { q, as, room, migrate, install } = env;
  await install();
  await migrate("20261215050000_place_links.sql");
  await as(A);
  const [{ id: place }, { id: cafe }] = await q(
    "insert into places(couple_id,name) values($1,'식당'),($1,'카페') returning id", [room],
  );
  const changes = async () =>
    (await q("select links_revision,revision,media_revision from couples"))[0];
  const schedule = (plan, target = place) => q(
    "insert into place_plan_links(couple_id,place_id,plan_id) values($1,$2,$3) returning id",
    [room, target, plan],
  );
  const attach = (photo, target = place) => q(
    "insert into place_media(couple_id,place_id,media_id) values($1,$2,$3) returning id",
    [room, target, photo],
  );
  const cover = async (photo, previous = null, target = place) =>
    (await q("select set_place_cover($1,$2,$3) ok", [target, photo, previous]))[0].ok;
  const register = (item, target = place) =>
    q("select register_place_photo($1,$2::jsonb) ok", [target, JSON.stringify(item)]);
  return { ...env, place, cafe, changes, schedule, attach, cover, register };
}

test("맛집과 데이트의 다대다 연결·해제와 보관 복구가 양쪽에 반영되고 동선은 보존된다", async (t) => {
  const { q, as, room, place, cafe, changes, schedule, archive, restore } = await linkedPlaces(t);
  const stops = [{ place_id: place, name: "저장 당시 이름", time: "18:00" }];
  const [past, future, bucket, personal] = await q(
    `insert into plans(couple_id,title,kind,start_day,end_day,stops) values
      ($1,'지난 만남','date','2026-01-01','2026-01-02',$2),
      ($1,'다음 만남','date','2028-01-01','2028-01-01','[]'),
      ($1,'언젠가','date',null,null,'[]'),
      ($1,'개인','personal','2026-01-01','2026-01-01','[]') returning id`,
    [room, JSON.stringify(stops)],
  );
  const start = await changes();
  const [original] = await schedule(past.id);
  await assert.rejects(schedule(past.id), { code: "23505" });
  await assert.rejects(schedule(bucket.id));
  await assert.rejects(schedule(personal.id));
  await as(B);
  assert.deepEqual(await q("select id from place_plan_links"), [original]);
  await schedule(future.id);
  await schedule(past.id, cafe);
  await as(A);
  assert.deepEqual(await changes(), {
    ...start, links_revision: 3, revision: start.revision + 3,
  });
  assert.equal((await q("select * from place_plan_links")).length, 3);
  await assert.rejects(q("update place_plan_links set place_id=$1", [cafe]));
  await assert.rejects(q("update couples set links_revision=0"));
  assert.ok(await archive(place, 1));
  const archived = await changes();
  await as(B);
  assert.deepEqual(await q("select place_id from place_plan_links"), [{ place_id: cafe }]);
  assert.deepEqual(await q("delete from place_plan_links where id=$1 returning id", [original.id]), []);
  await as(A);
  assert.ok(await restore(place, 2));
  assert.ok((await changes()).links_revision > archived.links_revision);
  await as(B);
  assert.equal((await q("select * from place_plan_links")).length, 3);
  const unlink = () => q("delete from place_plan_links where id=$1 returning id", [original.id]);
  assert.deepEqual(await unlink(), [original]);
  const [replacement] = await schedule(past.id);
  assert.notEqual(replacement.id, original.id);
  assert.deepEqual(await unlink(), []); // A stale delete cannot remove a newer association.
  assert.deepEqual(await q("select stops,revision from plans where id=$1", [past.id]), [{ stops, revision: 1 }]);
  await q("delete from plans where id=$1", [past.id]);
  assert.deepEqual(await q("select plan_id from place_plan_links"), [{ plan_id: future.id }]);
  const beforeBucket = await changes();
  await q("update plans set start_day=null,end_day=null where id=$1", [future.id]);
  assert.deepEqual(await q("select * from place_plan_links"), []);
  assert.ok((await changes()).links_revision > beforeBucket.links_revision);
  await q("update plans set start_day='2028-01-02',end_day='2028-01-02' where id=$1", [future.id]);
  assert.deepEqual(await q("select plan_id from place_plan_links"), [{ plan_id: future.id }]);
  assert.equal((await q("select * from places")).length, 2);
});

test("맛집 사진 등록은 원자적이며 재시도, 대표 변경 충돌, 삭제 권한과 원본을 보호한다", async (t) => {
  const { q, as, room, place, cafe, put, remove, changes, attach, cover, register, archive, restore } =
    await linkedPlaces(t);
  const photo = () => {
    const id = crypto.randomUUID();
    return {
      id, couple_id: room, path: room + "/" + A + "/" + id + ".heic",
      mime: "image/heic", day: "2026-12-01", caption: "맛있었던 날", favorite: true,
      thumbnail_path: room + "/" + A + "/" + id + ".thumb.jpg",
      file_size: 1024, width: 960, height: 600, plan_id: null,
    };
  };
  const first = photo();
  const second = photo();
  await assert.rejects(register(first), /원본/);
  await put(first.path);
  await assert.rejects(register(first), /미리보기/);
  await put(first.thumbnail_path);
  await assert.rejects(register({ ...first, mime: "video/mp4" }));
  await assert.rejects(register({ ...first, plan_id: crypto.randomUUID() }));
  await assert.rejects(register(first, crypto.randomUUID()));
  assert.deepEqual(await q("select id from media"), []);
  assert.deepEqual(await q("select id from place_media"), []);
  assert.deepEqual(await register(first), [{ ok: true }]);
  const created = await changes();
  assert.deepEqual(await register(first), [{ ok: true }]);
  assert.deepEqual(await changes(), created);
  await put(second.path);
  await put(second.thumbnail_path);
  await register(second);
  assert.deepEqual(await remove(first.path), []);
  assert.deepEqual(await remove(first.thumbnail_path), []);
  await as(B);
  assert.deepEqual(await q(
    "select author_id,plan_id,thumbnail_path,favorite,caption from media where id=$1", [first.id],
  ), [{ author_id: A, plan_id: null, thumbnail_path: first.thumbnail_path, favorite: true, caption: first.caption }]);
  await assert.rejects(register(first));
  await assert.rejects(q("update place_media set is_cover=true"));
  await assert.rejects(q(
    "insert into place_media(couple_id,place_id,media_id,is_cover) values($1,$2,$3,true)",
    [room, cafe, first.id],
  ));
  await attach(first.id, cafe);
  await assert.rejects(attach(first.id, cafe), { code: "23505" });
  const beforeCover = await changes();
  assert.ok(await cover(first.id));
  await as(A);
  assert.equal(await cover(second.id), false); // Stale null cover.
  assert.equal(await cover(crypto.randomUUID(), first.id), false);
  assert.equal((await changes()).links_revision, beforeCover.links_revision + 1);
  assert.ok(await cover(second.id, first.id));
  assert.deepEqual(await q("select media_id from place_media where is_cover"), [{ media_id: second.id }]);
  assert.equal((await changes()).media_revision, beforeCover.media_revision);
  assert.ok(await archive(place, 1));
  assert.equal(await cover(first.id, second.id), false);
  assert.deepEqual(await q("select place_id from place_media"), [{ place_id: cafe }]);
  assert.equal((await q("select * from media")).length, 2);
  assert.ok(await restore(place, 2));
  await as(B);
  assert.equal((await q("select * from place_media")).length, 3);
  assert.deepEqual(await q("delete from place_media returning id"), []);
  assert.deepEqual(await q("delete from media returning id"), []);
  await as(A);
  await q("delete from place_media where place_id=$1 and media_id=$2", [place, first.id]);
  await assert.rejects(register(first), /변경/); // Late retry must not resurrect the link.
  assert.equal((await q("select * from media")).length, 2);
  assert.deepEqual(await q("select * from media_cleanup"), []);
  await q("delete from media where id=$1", [second.id]);
  assert.deepEqual(await q("select media_id,place_id from place_media"), [{ media_id: first.id, place_id: cafe }]);
  assert.deepEqual(await q("select id from media_cleanup"), [{ id: second.id }]);
  assert.deepEqual(await q("select path from media"), [{ path: first.path }]);
});

test("미등록 계정·다른 공간·동영상은 맛집 사진과 데이트 연결에 접근할 수 없다", async (t) => {
  const { db, q, as, room, place, put, schedule, attach, cover, register } = await linkedPlaces(t);
  const path = room + "/" + A + "/original.jpg";
  const video = room + "/" + A + "/video.mov";
  await put(path);
  await put(video);
  const [{ id: plan }] = await q(
    "insert into plans(couple_id,kind,title,start_day,end_day) values($1,'date','소풍','2026-12-12','2026-12-12') returning id",
    [room],
  );
  const [photo, clip] = await q(
    `insert into media(couple_id,path,mime,plan_id,day) values
      ($1,$2,'image/jpeg',$4,'2026-12-12'),($1,$3,'video/quicktime',$4,'2026-12-12') returning id`,
    [room, path, video, plan],
  );
  await assert.rejects(attach(clip.id), { code: "42501" });
  await attach(photo.id);
  await schedule(plan);
  await db.exec("reset role");
  const [{ id: other }] = await q("insert into couples(start_day) values('2026-01-01') returning id");
  const [{ id: elsewhere }] = await q(
    "insert into places(couple_id,name,author_id) values($1,'다른 공간',$2) returning id", [other, C],
  );
  // A privileged import cannot bypass the composite FK even when updating
  // directly (no RLS or BEFORE INSERT guard on this path).
  for (const table of ["place_media", "place_plan_links"]) {
    await assert.rejects(q("update " + table + " set place_id=$1", [elsewhere]), { code: "23503" });
  }
  await as(A);
  await assert.rejects(attach(photo.id, elsewhere));
  await assert.rejects(schedule(plan, elsewhere));
  await as(C);
  for (const table of ["place_media", "place_plan_links"]) {
    assert.deepEqual(await q("select * from " + table), []);
    assert.deepEqual(await q("delete from " + table + " returning id"), []);
  }
  await assert.rejects(attach(photo.id));
  await assert.rejects(schedule(plan));
  await assert.rejects(register({ ...photo, couple_id: room, path, mime: "image/jpeg" }));
  assert.equal(await cover(photo.id), false);
  await db.exec("reset role; set role anon");
  await assert.rejects(q("select * from place_media"));
  await assert.rejects(q("select * from place_plan_links"));
  await assert.rejects(cover(photo.id));
  await assert.rejects(register({}));
  await as(B);
  await q("delete from place_plan_links where place_id=$1", [place]);
  assert.deepEqual(await q("select id,plan_id from media where id=$1", [photo.id]), [{ ...photo, plan_id: plan }]);
  assert.deepEqual(await q("select media_id from place_media"), [{ media_id: photo.id }]);
});

test("내 소개 카드는 즉시 공유되고 작성자만 변경하며 이전 번역과 충돌을 처리한다", async (t) => {
  await checkAboutCards(await linkedPlaces(t), A, B, C);
});

async function homesDatabase(t) {
  const env = await placeDatabase(t);
  const { as, install, migrate, q, room } = env;
  await install();
  await migrate(startDayMigration);
  await migrate("20261215050000_place_links.sql");
  await as(A);
  await q("insert into places(couple_id,name) values($1,'기존 식당')", [room]);
  await migrate("20261215070000_homes.sql");
  await as(A);
  // Synthetic points, not residential addresses.
  const save = async (user, version = null, lat = 4, lng = 5, target = room) =>
    (await q("select save_home($1,$2,$3,$4,$5) value", [target, user, lat, lng, version]))[0].value;
  const remove = async (user, version, target = room) =>
    (await q("select remove_home($1,$2,$3) ok", [target, user, version]))[0].ok;
  const read = () => q("select * from homes order by user_id");
  const versions = async () =>
    (await q("select revision,homes_revision,places_revision,links_revision,media_revision from couples"))[0];
  return { ...env, save, remove, read, versions };
}

test("같은 좌표도 집마다 구분하고 두 계정의 변경 번호만 갱신한다", async (t) => {
  const { as, q, room, read, save, remove, versions } = await homesDatabase(t);
  const initial = await versions();
  assert.equal(initial.homes_revision, 0);
  assert.deepEqual(await read(), []);
  const first = await save(A);
  assert.deepEqual(first, { user_id: A, couple_id: room, lat: 4, lng: 5, revision: first.revision });
  await as(B);
  assert.deepEqual(await read(), [first]);
  const second = await save(B);
  await as(A);
  assert.deepEqual(await read(), [first, second]);
  assert.equal(await save(A), null); // Two requests to create one pin.
  const moved = await save(A, first.revision, -2, 3);
  assert.notEqual(moved.revision, first.revision);
  assert.equal(moved.lat, -2);
  assert.equal(await save(A, first.revision), null);
  assert.equal(await remove(A, first.revision), false);
  await as(B);
  assert.deepEqual(await read(), [moved, second]);
  assert.equal(await remove(B, second.revision), true);
  await as(A);
  assert.deepEqual(await read(), [moved]);
  await as(B);
  const recreated = await save(B);
  assert.notEqual(recreated.revision, second.revision);
  assert.equal(await remove(B, second.revision), false);
  assert.equal(await save(B, second.revision), null);
  await as(A);
  assert.deepEqual(await read(), [moved, recreated]);
  assert.deepEqual(await versions(), { ...initial, revision: initial.revision + 5, homes_revision: 5 });
  assert.deepEqual(await q("select name from places"), [{ name: "기존 식당" }]);
});

test("집 정보의 범위·소속·소유자 검증과 다른 커플·비로그인 격리", async (t) => {
  const { as, db, q, room, read, save, remove, versions } = await homesDatabase(t);
  for (const [lat, lng] of [[86,0], [-86,0], [0,-181], [0,181], [null,0], [0,null], ["NaN",0], [0,"Infinity"]])
    await assert.rejects(save(A, null, lat, lng), { code: "22023" });
  const first = await save(A);
  const changed = await versions();
  await db.exec("reset role");
  const [{ id: other }] = await q("insert into couples(start_day) values(current_date) returning id");
  await q("insert into members(user_id,couple_id,slot,nickname) values($1,$2,1,'다른 사람')", [C, other]);
  const direct = (target, user) =>
    q("insert into homes(couple_id,user_id,lat,lng) values($1,$2,4,5)", [target, user]);
  await assert.rejects(direct(other, B), { code: "23503" });
  await direct(other, C);
  const deny = (request) => assert.rejects(request, { code: "42501" });
  await as(B);
  assert.deepEqual(await read(), [first]);
  await deny(save(A, first.revision));
  await deny(remove(A, first.revision));
  await deny(save(B, null, 4, 5, other));
  await deny(remove(B, first.revision, other));
  await deny(save(null));
  await deny(direct(room, B));
  await deny(q("update homes set user_id=$1", [B]));
  await deny(q("update homes set couple_id=$1", [other]));
  await deny(q("update homes set lat=3"));
  await deny(q("delete from homes"));
  await as(C);
  assert.deepEqual(await read(), []); // Only the explicitly paired accounts are active.
  await deny(save(C));
  await deny(save(A, first.revision));
  await deny(remove(A, first.revision));
  await db.exec("reset role; set role anon");
  await deny(read());
  await deny(save(A));
  await deny(remove(A, first.revision));
  await as(A);
  assert.deepEqual(await read(), [first]);
  assert.deepEqual(await versions(), changed);
});

test("보관된 초기 SQL 업그레이드 시 언어·개인 정보·기존 사진 격리",async(t)=>{
  const env=await placeDatabase(t);
  const { db, q, room, as, put, remove, migrate } = env;
  // Install the published schema in chronological order. Keep the existing
  // pair, profile, answer, private wish and original intact on upgrade.
  await env.install();
  await migrate("20261215043000_pair_start_day.sql");
  await migrate("20261215050000_place_links.sql");
  await migrate("20261215070000_homes.sql");
  await as(A);
  await q("insert into answers(couple_id,question,body) values($1,'walk','예약한 맛집부터')", [room]);
  await q("insert into wishes(couple_id,private,kind,title) values($1,true,'깜짝 선물','메모')", [room]);
  const MiB = 1024 * 1024;
  const make = (mime = "image/jpeg", ext = "jpg", bytes = 1000) => {
    const id = crypto.randomUUID();
    const base = `${room}/${A}/${id}`;
    return {
      id, couple_id: room, author_id: A, day: "2026-12-15", mime,
      path: base + "." + ext, file_size: bytes, thumbnail_path: base + ".thumb.jpg",
    };
  };
  const original = (item) => ({ ...item, thumbnail_path: null });
  const insert = (item) => q(
    `insert into media(id,couple_id,path,mime,day,thumbnail_path,file_size)
     values($1,$2,$3,$4,$5,$6,$7)`,
    [item.id, item.couple_id, item.path, item.mime, item.day, item.thumbnail_path, item.file_size],
  );
  const del = (item) => q("delete from media where id=$1 returning id", [item.id]);
  const setCover = (path) => q("update couples set cover_path=$1", [path]);
  const legacy = original(make());
  legacy.path = `${room}/${A}/${legacy.id}.jpg`;
  await put(legacy.path);
  await insert(legacy);
  await setCover(legacy.path);
  const before = await q("select * from media");
  const profile = () => q("select start_day::text,cover_path from couples");
  const oldProfile = await profile();
  await migrate("20261215100000_language.sql");
  await as(A);
  // A legacy nested path must stop the migration, never turn into an R2 key.
  const collision = `${room}/${A}/r2/old.jpg`;
  await put(collision);
  await setCover(collision);
  await assert.rejects(migrate("20261215110000_r2_media.sql"), /reserved R2 namespace/);
  await db.exec("rollback");
  await as(A);
  assert.equal((await profile())[0].cover_path, collision);
  await setCover(legacy.path);
  await remove(collision);
  await migrate("20261215110000_r2_media.sql");
  await migrate("20261215120000_quiz.sql");
  await migrate("20261215130000_about_cards.sql");
  await as(A);
  assert.deepEqual(await profile(), oldProfile);
  assert.deepEqual(await q("select body,prediction from answers"), [
    { body: "예약한 맛집부터", prediction: null },
  ]);
  assert.deepEqual(await q("select title from wishes"), [{ title: "메모" }]);
  const locales = () => q("select locale from members order by slot");
  const language = (uid, locale) =>
    q("update members set locale=$2 where user_id=$1 returning locale", [uid, locale]);
  assert.deepEqual(await locales(), [{ locale: null }, { locale: null }]);
  await assert.rejects(language(A, "xx"), { code: "23514" });
  await language(A, "ko");
  assert.deepEqual(await language(B, "ko"), []);
  await as(B);
  await language(B, "ru");
  assert.deepEqual(await language(A, "ru"), []);
  assert.deepEqual(await q("select * from answers"), []);
  assert.deepEqual(await q("select * from wishes"), []);
  await as(C);
  assert.deepEqual(await language(A, "ru"), []);
  assert.deepEqual(await locales(), []);
  await as(A);
  assert.deepEqual(await locales(), [{ locale: "ko" }, { locale: "ru" }]);
  assert.deepEqual(await q("select * from media"), before);
  assert.deepEqual(await q("select cover_path from couples"), [{ cover_path: legacy.path }]);
  await assert.rejects(del(legacy), /프로필/);
  await assert.rejects(q("update media set file_size=$1", [51 * MiB]));
  await assert.rejects(insert({ ...original(make()), path: `${room}/${A}/missing.jpg` }));
});
