import assert from "node:assert/strict";

export async function checkAboutCards({ as, db, q, room, migrate, changes }, A, B, C) {
  await as(A);
  await q("insert into wishes(couple_id,private,kind,title) values($1,true,'깜짝 선물','비공개')", [
    room,
  ]);
  await migrate("20261215130000_about_cards.sql");
  const [{ id: other }] = await q(
    "insert into couples(start_day) values ('2026-01-01') returning id",
  );
  await q("insert into members(user_id,couple_id,slot,nickname) values ($1,$2,1,'외부')", [
    C,
    other,
  ]);
  const cards = () => q("select * from about_cards");
  await as(A);
  assert.deepEqual(await cards(), []); // Writing hints never become records.
  const before = await changes();
  const insert = "insert into about_cards(category,source_lang,body) values($1,$2,$3) returning *";
  await assert.rejects(q(insert, ["bad", "ko", "본문"]));
  await assert.rejects(q(insert, ["likes", "en", "본문"]));
  await assert.rejects(q(insert, ["likes", "ko", " \t\n "]));
  await assert.rejects(q(insert, ["likes", "ru", "\u3000\ufeff\u00a0"]));
  await assert.rejects(q(insert, ["likes", "ko", "가".repeat(1201)]));
  for (const [column, value] of [
    ["author_id", B],
    ["couple_id", other],
    ["revision", 9],
  ]) {
    await assert.rejects(
      q(
        `insert into about_cards(category,source_lang,body,${column})
      values('food','ru','Тест',$1)`,
        [value],
      ),
    );
  }
  const [created] = await q(insert, ["support", "ko", "손을 잡아 줘."]);
  const { id } = created;
  assert.equal(created.author_id, A);
  assert.equal(created.couple_id, room);
  assert.equal(created.title, "");
  assert.equal(created.revision, 1);
  const added = await changes();
  assert.ok(added.revision > before.revision);
  assert.equal(added.media_revision, before.media_revision);
  const edit = (revision, body) =>
    q("update about_cards set body=$3 where id=$1 and revision=$2 returning *", [
      id,
      revision,
      body,
    ]);
  const remove = (revision) =>
    q("delete from about_cards where id=$1 and revision=$2 returning id", [id, revision]);
  await as(B);
  assert.deepEqual(await cards(), [created]);
  assert.deepEqual(await q("select title from wishes"), []);
  assert.deepEqual(await edit(1, "위조"), []);
  assert.deepEqual(await q("update about_cards set pinned=true returning id"), []);
  assert.deepEqual(await remove(1), []);
  assert.deepEqual(await changes(), added);
  await as(C);
  assert.deepEqual(await cards(), []);
  await assert.rejects(q(insert, ["likes", "ru", "Тест"]));
  assert.deepEqual(await edit(1, "다른 커플"), []);
  assert.deepEqual(await remove(1), []);
  await db.exec("reset role; set role anon");
  await assert.rejects(cards());
  await assert.rejects(remove(1));
  await as(A);
  await assert.rejects(q("update about_cards set author_id=$1", [B]));
  await assert.rejects(q("update about_cards set couple_id=$1", [other]));
  await assert.rejects(q("update about_cards set revision=100"));
  const [translated] = await q(
    `update about_cards set title='산책', translated_title='Прогулка',
    translated_body='Возьми меня за руку.' where id=$1 and revision=1 returning *`,
    [id],
  );
  assert.deepEqual(await edit(1, "이전 버전"), []);
  assert.deepEqual(await remove(1), []);
  assert.ok((await changes()).revision > added.revision);
  await as(B);
  assert.deepEqual(await cards(), [translated]);
  await as(A);
  const [pinned] = await q(
    "update about_cards set pinned=true where id=$1 and revision=2 returning *",
    [id],
  );
  assert.equal(pinned.pinned, true);
  assert.equal(pinned.translated_body, translated.translated_body);
  const [newTitle] = await q(
    "update about_cards set title='약속' where id=$1 and revision=3 returning *",
    [id],
  );
  assert.equal(newTitle.translated_title, "");
  const [edited] = await edit(4, "잠시 기다려 줘.");
  assert.equal(edited.translated_body, "");
  assert.equal(edited.revision, 5);
  await as(B);
  assert.deepEqual(await cards(), [edited]);
  const beforeDelete = await changes();
  await as(A);
  assert.deepEqual(await remove(5), [{ id }]);
  assert.deepEqual(await q("select title from wishes"), [{ title: "비공개" }]);
  await as(B);
  assert.deepEqual(await cards(), []);
  assert.ok((await changes()).revision > beforeDelete.revision);
}
