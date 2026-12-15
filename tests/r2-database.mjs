import assert from "node:assert/strict";

// The simulated service role stands in for the Next route after an object
// check. A browser can submit metadata but cannot issue its own receipt.
export async function checkR2(env, A, B, C) {
  const { db, q, room, as, put, remove, migrate } = env;
  // Install the published schema in chronological order. Keep the existing
  // pair, profile, answer, private wish and original intact on upgrade.
  await env.install();
  await migrate("20261215043000_pair_start_day.sql");
  await migrate("20261215050000_place_links.sql");
  await migrate("20261215070000_homes.sql");
  await as(A);
  const [{ id: place }] = await q(
    "insert into places(couple_id,name) values($1,'식당') returning id", [room],
  );
  const register = (item) =>
    q("select register_place_photo($1,$2::jsonb) ok", [place, JSON.stringify(item)]);
  const cover = async (id) =>
    (await q("select set_place_cover($1,$2,null) ok", [place, id]))[0].ok;
  await q("insert into answers(couple_id,question,body) values($1,'walk','예약한 맛집부터')", [room]);
  await q("insert into wishes(couple_id,private,kind,title) values($1,true,'깜짝 선물','메모')", [room]);
  const service = () => db.exec("reset role; set role service_role");
  const MiB = 1024 * 1024;
  const make = (mime = "image/jpeg", ext = "jpg", bytes = 1000) => {
    const id = crypto.randomUUID();
    const base = `${room}/${A}/r2/${id}`;
    return {
      id, couple_id: room, author_id: A, day: "2026-12-15", mime,
      path: base + "." + ext, file_size: bytes, thumbnail_path: base + ".thumb.jpg",
    };
  };
  const original = (item) => ({ ...item, thumbnail_path: null });
  const thumb = (item) => ({ ...item, path: item.thumbnail_path, mime: "image/jpeg", file_size: 321 });
  const verify = async (item) => (await q(
    "select public.verify_r2_upload($1::jsonb) ok", [JSON.stringify(item)],
  ))[0].ok;
  const state = async (item, owner = A) =>
    (await q("select public.r2_upload_state($1,$2) s", [item.id, owner]))[0].s;
  const abandon = async (item, owner = A) =>
    (await q("select public.r2_abandon_upload($1,$2,$3) ok", [item.id, item.path, owner]))[0].ok;
  const ack = async (item, owner = A) =>
    (await q("select public.ack_r2_cleanup($1,$2,$3) ok", [item.id, item.path, owner]))[0].ok;
  const insert = (item) => q(
    `insert into media(id,couple_id,path,mime,day,thumbnail_path,file_size)
     values($1,$2,$3,$4,$5,$6,$7)`,
    [item.id, item.couple_id, item.path, item.mime, item.day, item.thumbnail_path, item.file_size],
  );
  const del = (item) => q("delete from media where id=$1 returning id", [item.id]);
  const pending = () => q("select id,path,thumbnail_path from media_cleanup");
  const setCover = (path) => q("update couples set cover_path=$1", [path]);
  const deny = (request) => assert.rejects(request, { code: "42501" });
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
  const photo = make(), video = make("video/quicktime", "mov", 1024 * MiB);
  await deny(put(photo.path));
  await deny(register(photo));
  await assert.rejects(setCover(photo.path));
  assert.equal((await q("select queue_abandoned_upload($1,$2) ok", [photo.id, photo.path]))[0].ok, false);
  for (const user of [A, B, C, null]) {
    if (user) await as(user);
    else await db.exec("reset role; set role anon");
    await deny(verify(photo));
    await deny(state(photo));
    await deny(abandon(photo));
    await deny(ack(photo));
    await deny(q("select * from saitnal_private.r2_receipts"));
  }

  await service();
  assert.equal(await state(photo), "open");
  assert.equal(await state(photo, C), "denied");
  assert.equal(await state(legacy), "denied");
  await deny(verify({ ...photo, author_id: C }));
  await deny(verify({ ...photo, couple_id: crypto.randomUUID() }));
  await assert.rejects(verify({ ...photo, path: photo.path.replace(A, B) }));
  await assert.rejects(verify({ ...photo, mime: "video/mp4" }));
  await assert.rejects(verify({ ...photo, file_size: 50 * MiB + 1 }));
  await assert.rejects(verify({ ...video, file_size: 1024 * MiB + 1 }));
  await assert.rejects(verify(thumb(photo))); // No original yet.
  assert.equal(await verify(photo), true);
  assert.equal(await verify(photo), true);
  await assert.rejects(verify({ ...photo, file_size: 999 }));
  assert.equal(await state(photo, B), "denied");
  await as(A);
  await deny(register(photo)); // Original is verified, thumbnail is not.
  await deny(insert({ ...original(photo), file_size: 987 }));
  await deny(insert({ ...original(photo), mime: "video/mp4" }));
  await deny(insert({ ...original(photo), path: video.path }));
  await as(B);
  await deny(insert(original(photo)));
  await deny(q(
    `insert into media(id,couple_id,author_id,path,mime,day,file_size)
      values($1,$2,$3,$4,'image/jpeg',current_date,$5)`,
    [photo.id, room, A, photo.path, photo.file_size],
  ));
  await service();
  await verify(thumb(photo));
  await verify(thumb(photo));
  await verify(video);
  await as(A);
  await assert.rejects(register(original(video)));
  await assert.rejects(register({ ...photo, thumbnail_path: video.thumbnail_path }));
  assert.deepEqual(await register(photo), [{ ok: true }]);
  assert.deepEqual(await register(photo), [{ ok: true }]);
  assert.equal(await cover(photo.id), true);
  await insert(original(video));
  await assert.rejects(setCover(video.path));
  await setCover(photo.path);
  await assert.rejects(del(photo), /프로필/);
  await assert.rejects(q("update media set thumbnail_path=null where id=$1", [photo.id]));
  const attach = () => q(
    "update media set thumbnail_path=$1 where id=$2", [video.thumbnail_path, video.id],
  );
  assert.ok((await q("select claim_media_thumbnail($1) token", [video.id]))[0].token);
  await deny(attach());
  await service();
  assert.equal(await state(photo), "active");
  assert.equal(await verify(photo), true);
  assert.equal(await abandon(photo), false);
  assert.equal(await ack(photo), false);
  await verify(thumb(video));
  await as(B);
  await deny(attach());
  assert.equal((await q("select id from media")).length, 3);
  assert.deepEqual(await del(video), []);
  await q("update media set favorite=true");
  await as(C);
  assert.deepEqual(await q("select * from media"), []);
  await as(A);
  await attach();
  assert.equal((await q("select claim_media_thumbnail($1) token", [video.id]))[0].token, null);
  await setCover(photo.thumbnail_path);
  await assert.rejects(del(photo), /프로필/);
  await setCover(null);
  await del(photo);
  assert.deepEqual(await q("select * from place_media"), []);
  await assert.rejects(setCover(photo.path));
  await deny(register(photo));
  const job = [{ id: photo.id, path: photo.path, thumbnail_path: photo.thumbnail_path }];
  assert.deepEqual(await pending(), job);
  assert.deepEqual(await q("delete from media_cleanup returning id"), []);
  await as(B);
  assert.deepEqual(await pending(), []);
  await service();
  assert.equal(await state(photo), "closed");
  assert.equal(await ack(photo, B), false);
  assert.equal(await ack({ ...photo, path: video.path }), false);
  await as(A);
  assert.deepEqual(await pending(), job);
  await service();
  assert.equal(await ack(photo), true);
  assert.equal(await state(photo), "closed"); // Lost completion response after cleanup.
  await deny(verify(photo));
  await deny(verify(thumb(photo)));
  const cancelled = make();
  assert.equal(await abandon(cancelled, B), false);
  assert.equal(await abandon(cancelled), true);
  assert.equal(await abandon(cancelled), true);
  assert.equal(await ack(cancelled), true);
  await deny(verify(cancelled));
  await as(A);
  assert.deepEqual(await pending(), []);
  await del(legacy); // Supabase cleanup still requires Storage deletion.
  assert.deepEqual(await q("delete from media_cleanup returning id"), []);
  await remove(legacy.path);
  assert.deepEqual(await q("delete from media_cleanup returning id"), [{ id: legacy.id }]);
}
