import { test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { assets } from "../lib/server/assets.ts";
import { assetFixture } from "./assets-fixture.mjs";

const uuid = () => crypto.randomUUID();
const hash = "d".repeat(64);
const driveId = ({ room, id, version }) =>
  createHash("sha256")
    .update(`mock:slot1:${room}:album:${id}:${version}`)
    .digest("hex");
const file = ({ job, id, version, preset, token }) => ({
  bytes: 100,
  key: "v1/" + id + "/" + token + (job === "poster" ? ".jpg" : ".mp4"),
  hash,
  budgetId: [job, id, version, preset, token].join(":"),
});
const denied = (request) => assert.rejects(request, { code: "42501" });

test("기존 Supabase와 R2 앨범, 장소·데이트 연결과 대표 사진은 변경하지 않는다", async (t) => {
  const read = async (q) => ({
    media: await q("select * from media order by id"),
    covers: await q("select cover_path from couples"),
    places: await q("select * from place_media"),
    files: await q("select * from storage.objects"),
  });
  let before;
  const { as, q, db, A, rpc } = await assetFixture(t, {
    async beforeMigration({ q, as, A, service, room }) {
      await as(A);
      const [{ id: place }] = await q(
        "insert into places(couple_id,name) values($1,'산책') returning id",
        [room],
      );
      const [{ id: date }] = await q(
        "insert into plans(couple_id,kind,title) values($1,'date','전시회') returning id",
        [room],
      );
      const path = `${room}/${A}/${uuid()}.jpg`;
      await q(
        "insert into storage.objects(bucket_id,name) values ('saitnal-media',$1)",
        [path],
      );
      await q(
        "insert into media(couple_id,path,mime,day,plan_id,caption) values($1,$2,'image/jpeg',current_date,$3,'약속')",
        [room, path, date],
      );
      await q("update couples set cover_path=$1", [path]);
      const id = uuid();
      const item = {
        id,
        couple_id: room,
        author_id: A,
        path: `${room}/${A}/r2/${id}.jpg`,
        mime: "image/jpeg",
        file_size: 32,
        day: "2026-12-16",
      };
      await service();
      await q("select verify_r2_upload($1::jsonb)", [JSON.stringify(item)]);
      await as(A);
      await q("select register_place_photo($1,$2::jsonb)", [
        place,
        JSON.stringify(item),
      ]);
      before = await read(q);
    },
  });
  await as(A);
  assert.deepEqual(await read(q), before);
  await assert.rejects(q("update media set file_size=512"));
  await assert.rejects(
    q("delete from media where path=(select cover_path from couples)"),
  );
  await rpc("connect", { owner: A });
  assert.equal(await rpc("candidate"), null);
  await db.exec("reset role");
  assert.deepEqual(await q("select * from saitnal_private.drive_receipts"), []);
});

test("모의 연결과 동의, 소유자·영수증·한도 검증, 서명 경로 사칭 방지, 저작자 삭제", async (t) => {
  const { A, B, C, room, db, q, as, rpc, attach } = await assetFixture(t);
  const run = (action, input) => assets(action, input, rpc);
  const args = {
    owner: B,
    id: uuid(),
    mime: "image/heic",
    size: 50 * 1024 ** 2,
  };
  for (const id of [A, B, C, null]) {
    if (id) await as(id);
    else await db.exec("reset role;set role anon");
    await denied(q("select public.drive_assets('connect','{}'::jsonb)"));
    for (const name of [
      "drive_receipts",
      "drive_tasks",
      "drive_variants",
      "drive_settings",
    ])
      await denied(q("select * from saitnal_private." + name));
  }
  await assert.rejects(run("begin", args), { status: 503 });
  await assert.rejects(run("connect", { owner: B }), { status: 403 });
  await assert.rejects(run("settings", { owner: C }), { status: 403 });
  assert.equal((await run("connect", { owner: A })).connected, true);
  await assert.rejects(run("begin", args), { status: 403 });
  assert.equal((await run("consent", { owner: B })).consented, true);
  await assert.rejects(run("begin", { ...args, size: args.size + 1 }), {
    status: 409,
  });
  await assert.rejects(
    run("begin", { ...args, mime: "video/mp4", size: 1024 ** 3 + 1 }),
    { status: 409 },
  );
  assert.equal(await run("known", args), null);
  const initial = await run("begin", args);
  assert.deepEqual(await run("known", args), initial);
  await assert.rejects(run("known", { ...args, owner: A }), { status: 403 });
  await assert.rejects(run("revoke", { owner: A }), { status: 403 });
  assert.equal((await run("revoke", args)).consented, false);
  await assert.rejects(run("uploaded", args), { status: 403 });
  await run("consent", args);
  assert.deepEqual(await run("begin", args), initial);
  assert.equal(initial.path, `${room}/${B}/drive/${args.id}.heic`);
  await assert.rejects(run("inspect", { ...args, owner: A }), { status: 403 });
  await assert.rejects(run("begin", { ...args, size: 1 }), { status: 409 });
  await assert.rejects(run("verify", { ...args, hash, driveId: uuid() }), {
    status: 409,
  });
  await denied(attach(initial));
  await denied(
    q(
      "insert into storage.objects(bucket_id,name) values('saitnal-media',$1)",
      [initial.path],
    ),
  );
  assert.equal((await run("uploaded", args)).status, "uploaded");
  const trusted = { ...args, hash, driveId: driveId(initial) };
  await assert.rejects(run("verify", { ...trusted, driveId: hash }), {
    status: 409,
  });
  await assert.rejects(run("verify", { ...trusted, hash: "bad" }), {
    status: 409,
  });
  const source = await run("verify", trusted);
  assert.deepEqual(await run("verify", trusted), source);
  await assert.rejects(run("verify", { ...trusted, driveId: uuid() }), {
    status: 409,
  });
  await assert.rejects(run("lookup", args), { status: 403 });
  await denied(attach({ ...source, size: 1 }));
  await denied(
    attach({
      ...source,
      thumbnail: source.path.replace(".heic", ".thumb.jpg"),
    }),
  );
  await denied(attach({ ...source, owner: A }));
  await as(B);
  const duplicate = `${room}/${B}/${args.id}.jpg`;
  await q(
    "insert into storage.objects(bucket_id,name) values('saitnal-media',$1)",
    [duplicate],
  );
  await denied(attach({ ...source, path: duplicate, mime: "image/jpeg" }));
  await denied(q("select queue_abandoned_upload($1,$2)", [args.id, duplicate]));
  await db.exec(
    "reset role; update saitnal_private.drive_receipts set created_at=now()-interval '1 day 1 second'",
  );
  assert.equal((await run("settings", { owner: A })).stale, 1);
  await as(B);
  const [{ id: place }] = await q(
    "insert into places(couple_id,name) values($1,'카페') returning id",
    [room],
  );
  const placeItem = {
    id: args.id,
    couple_id: room,
    path: source.path,
    mime: args.mime,
    file_size: args.size,
    day: "2026-12-16",
  };
  for (let i = 0; i < 2; i++)
    await q("select register_place_photo($1,$2::jsonb)", [
      place,
      JSON.stringify(placeItem),
    ]);
  const stage = await run("claim");
  assert.equal(stage.job, "stage");
  await run("complete", stage);
  const poster = await run("claim");
  assert.equal(poster.job, "poster");
  await assert.rejects(
    run("complete", { ...poster, file: { ...file(poster), key: "../secret" } }),
    { status: 409 },
  );
  const done = await run("complete", { ...poster, file: file(poster) });
  assert.equal(done.places, 1);
  assert.equal(done.thumbnail, source.path.replace(".heic", ".thumb.jpg"));
  await as(B);
  assert.deepEqual(await q("delete from media returning id"), []);
  await q("update couples set cover_path=$1", [done.thumbnail]);
  const del = { ...args, confirmed: true };
  await assert.rejects(run("delete", del), { status: 409 });
  await as(B);
  await q("update couples set cover_path=null");
  await q("select set_place_cover($1,$2,null)", [place, args.id]);
  await assert.rejects(run("delete", del), { status: 409 });
  await as(B);
  await q("delete from place_media where media_id=$1", [args.id]);
  await assert.rejects(run("delete", { ...del, owner: A }), { status: 403 });
  await assert.rejects(run("delete", args), { status: 403 });
  await assert.rejects(run("cancel", args), { status: 409 });
  assert.equal((await run("delete", del)).status, "deleted");
  assert.equal((await run("delete", del)).status, "deleted");
  await assert.rejects(run("begin", args), { status: 409 });
  await denied(attach(source));
  const jobs = [];
  for (let i = 0; i < 2; i++) {
    const job = await run("claim");
    jobs.push(job.job);
    if (job.job === "trash") await run("fail", { ...job, status: "reconnect" });
    else await run("complete", job);
  }
  assert.deepEqual(jobs.sort(), ["trash", "unlink"]);
  assert.equal(await run("claim"), null);
  await run("retry", args);
  const recovered = await run("claim");
  assert.equal(recovered.job, "trash");
  await run("complete", recovered);
  assert.equal(await run("claim"), null);
  await as(B);
  assert.deepEqual(await q("select * from media_cleanup"), []);
});

test("재생·변환 보호, 실제 재생 기록, 검증 실패 시 보존, 안전한 정리와 동시 재생성", async (t) => {
  const { A, B, C, q, db, as, rpc, attach } = await assetFixture(t);
  await rpc("connect", { owner: A });
  const video = async () => {
    const input = {
      owner: A,
      id: uuid(),
      mime: "video/quicktime",
      size: 1024 ** 3,
    };
    await rpc("begin", input);
    const uploaded = await rpc("uploaded", input);
    const src = await rpc("verify", {
      ...input,
      driveId: driveId(uploaded),
      hash,
    });
    await attach(src);
    for (const kind of ["stage", "poster", "playback"]) {
      const task = await rpc("claim");
      assert.equal(task.job, kind);
      assert.equal(await rpc("claim"), null);
      await rpc("complete", { ...task, file: file(task) });
    }
    return input;
  };
  const x = await video(),
    y = await video(),
    z = await video();
  const peer = { id: x.id, owner: B };
  assert.equal(await rpc("candidate"), null);
  const expire = () =>
    db.exec(
      "reset role;update saitnal_private.drive_receipts set play_until=now()-interval '1 second'",
    );
  await expire();
  await denied(rpc("lookup", { id: x.id, owner: C }));
  assert.equal((await rpc("lookup", peer)).owner, A);
  assert.equal((await rpc("lease", peer)).plays, 0);
  assert.equal((await rpc("played", peer)).plays, 1);
  await as(A);
  await q("update media set favorite=true where id=$1", [y.id]);
  const candidate = await rpc("candidate");
  assert.equal(candidate.id, z.id);
  await assert.rejects(rpc("complete", candidate));
  await assert.rejects(rpc("purge", { ...candidate, hash: "f".repeat(64) }));
  await assert.rejects(rpc("purge", { ...candidate, version: 2 }));
  await rpc("disconnect", { owner: A });
  assert.equal(await rpc("candidate"), null);
  assert.equal((await rpc("lease", peer)).status, "ready");
  await assert.rejects(rpc("purge", candidate));
  await rpc("fail", { ...candidate, status: "reconnect" });
  await rpc("connect", { owner: A });
  assert.equal((await rpc("lookup", z)).playback.hash, hash);
  const fav = await rpc("candidate");
  assert.equal(fav.id, y.id);
  await rpc("lease", y);
  await assert.rejects(rpc("purge", fav));
  await rpc("fail", { ...fav, status: "failed" });
  assert.equal(await rpc("candidate"), null);
  await expire();
  const remove = await rpc("candidate");
  assert.equal(remove.id, x.id);
  await rpc("purge", remove);
  await assert.rejects(rpc("lease", x));
  await assert.rejects(rpc("disconnect", { owner: A }));
  const after = await rpc("complete", remove);
  assert.equal(after.status, "evicted");
  assert.equal(after.playback, null);
  assert.deepEqual(after.poster, remove.poster);
  assert.equal(after.hash, remove.hash);
  assert.equal(after.driveId, remove.driveId);
  await as(B);
  assert.equal((await q("select * from media")).length, 3);
  assert.deepEqual(await q("select * from media_cleanup"), []);
  await Promise.all([rpc("enqueue", x), rpc("enqueue", peer)]);
  const task = await rpc("claim");
  assert.equal(task.job, "playback");
  assert.equal(task.id, x.id);
  assert.equal(await rpc("claim"), null);
  await rpc("fail", { ...task, status: "blocked" });
  assert.equal((await rpc("lookup", x)).status, "blocked");
  assert.equal(await rpc("claim"), null);
  await rpc("enqueue", peer);
  const same = await rpc("claim");
  assert.equal(same.version, task.version);
  assert.equal(same.preset, task.preset);
  assert.notEqual(same.token, task.token);
  await assert.rejects(rpc("complete", { ...task, file: file(task) }));
  assert.equal(
    (await rpc("complete", { ...same, file: file(same) })).status,
    "ready",
  );
  assert.equal(await rpc("claim"), null);
  // An uncertain DELETE must not let the scheduler unprotect an item or
  // subtract any bytes. Repair requires evidence for the exact object.
  await expire();
  const unknown = await rpc("candidate");
  await rpc("purge", unknown);
  const recovery = {
    ...unknown,
    outcome: "absent",
    key: unknown.playback.key,
    budgetId: unknown.playback.budgetId,
    budgetRemoved: true,
  };
  await assert.rejects(rpc("recover", recovery));
  await db.exec(
    "reset role; update saitnal_private.drive_tasks set expires_at=now()-interval '1 second' where state='deleting'",
  );
  await assert.rejects(rpc("recover", { ...recovery, key: "unrelated" }));
  await assert.rejects(rpc("recover", { ...recovery, budgetRemoved: false }));
  await assert.rejects(rpc("lease", x));
  assert.equal((await rpc("recover", recovery)).status, "evicted");
  assert.equal((await rpc("lookup", x)).hash, hash);
});

test("취소·삭제 직후 작업 토큰이 무효화되고 실패한 변환은 원본을 유지한다", async (t) => {
  const { A, rpc, attach } = await assetFixture(t);
  await rpc("connect", { owner: A });
  const input = {
    owner: A,
    id: uuid(),
    mime: "video/mp4",
    size: 52 * 1024 ** 2,
  };
  await rpc("begin", input);
  assert.equal((await rpc("cancel", input)).status, "deleted");
  const cancelled = await rpc("claim");
  assert.equal(cancelled.job, "stage");
  await rpc("complete", cancelled);
  await assert.rejects(rpc("uploaded", input));
  const another = { ...input, id: uuid() };
  await rpc("begin", another);
  const uploaded = await rpc("uploaded", another);
  const verified = await rpc("verify", {
    ...another,
    driveId: driveId(uploaded),
    hash,
  });
  await attach(verified);
  await rpc("complete", await rpc("claim"));
  const poster = await rpc("claim");
  await rpc("complete", { ...poster, file: file(poster) });
  const task = await rpc("claim");
  const failed = await rpc("fail", { ...task, status: "failed" });
  assert.equal(failed.status, "failed");
  assert.equal(failed.driveId, verified.driveId);
  assert.equal(failed.poster.hash, hash);
  await rpc("enqueue", another);
  const later = await rpc("claim");
  assert.equal(later.job, "playback");
  await rpc("delete", { ...another, confirmed: true });
  await assert.rejects(rpc("complete", { ...later, file: file(later) }));
  await denied(rpc("lookup", another));
  assert.equal(await rpc("candidate"), null);
});
