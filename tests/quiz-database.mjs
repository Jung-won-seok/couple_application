import assert from "node:assert/strict";

export async function checkQuiz({ db, q, as, room, changes, migrate }, A, B, C) {
  await as(A);
  const previous = await q(`
    insert into answers(couple_id,question,body) values
      ($1,'walk','목적지 없이 산책'),($1,'photo','이전의 알 수 없는 값'),
      ($1,'language','Как дела?'),($1,'first','a') returning *`, [room]);
  const initial = await changes();
  await db.exec("reset role; create publication supabase_realtime for table public.answers");
  await migrate("20261215120000_quiz.sql");
  assert.deepEqual(await q(`
    select tablename from pg_publication_tables
    where pubname='supabase_realtime' and tablename='answers'`), []);
  await as(A);
  assert.deepEqual(await changes(), initial);
  assert.deepEqual(await q("select * from answers order by id"),
    previous.map(row => ({ ...row, prediction: null })).sort((a,b) => a.id.localeCompare(b.id)));
  const submit = (id, body, prediction = null, cid = room) => q(
    "insert into answers(couple_id,question,body,prediction) values($1,$2,$3,$4) returning *",
    [cid, id, body, prediction],
  );
  const read = id => q("select * from answers where question=$1 order by author_id", [id]);
  for (const input of [
    ["guess01","a"], ["guess01","b","c"], ["guess02","예상","b"],
    ["guess21","a","b"], ["balance00","b"], ["balance01","b","a"],
    ["balance01","A"], ["balance02","선택"], ["talk01","aa","a"],
    ["talk02","\t\n　"], ["talk20","글".repeat(241)], ["talk05"," ".repeat(240)+"글"],
    ["weekend","목적지 없이 산책"], ["next","글","a"], ["unlisted","a"],
  ]) await assert.rejects(submit(...input));
  await assert.rejects(submit("guess01", "a", "b", crypto.randomUUID()));
  await assert.rejects(q(
    "insert into answers(couple_id,author_id,question,body,prediction) values($1,$2,'guess01','b','b')",
    [room, B],
  ));
  const [one] = await submit("guess01", "a", "b");
  assert.deepEqual(await read("guess01"), [one]);
  await assert.rejects(submit("guess01", "a", "a"), error => error.code === "23505");
  await assert.rejects(q("update answers set prediction='a' where question='guess01'"));
  await assert.rejects(q("delete from answers where question='guess01'"));
  assert.deepEqual(await changes(), initial);
  await as(B);
  assert.deepEqual(await q("select * from answers"), []);
  assert.deepEqual(await q("select id from answers where id=$1", [one.id]), []);
  assert.deepEqual(await q("select saitnal_private.answered('guess01') mine"), [{ mine: false }]);
  assert.deepEqual(await changes(), initial);
  const [two] = await submit("guess01", "b", "a");
  const published = await changes();
  assert.ok(published.revision > initial.revision);
  assert.equal(published.media_revision, initial.media_revision);
  assert.equal(published.links_revision, initial.links_revision);
  for (const uid of [A,B]) {
    await as(uid);
    assert.deepEqual(await read("guess01"), [one, two]);
    assert.deepEqual(await changes(), published);
  }
  const [talk] = await submit("talk20", "🙂".repeat(240));
  const [pick] = await submit("balance20", "a");
  await as(A);
  assert.deepEqual(await changes(), published);
  assert.deepEqual(await read("talk20"), []);
  assert.deepEqual(await read("balance20"), []);
  const [reply] = await submit("talk20", "Привет!");
  assert.deepEqual(await read("talk20"), [reply, talk]);
  assert.deepEqual(await read("balance20"), []);
  const [choice] = await submit("balance20", "b");
  assert.deepEqual(await read("balance20"), [choice, pick]);
  await as(B);
  await submit("walk", "b");
  assert.equal((await read("walk"))[0].body, "목적지 없이 산책");
  await as(C);
  assert.deepEqual(await q("select * from answers"), []);
  await assert.rejects(submit("guess01", "b", "b"));
  await db.exec("reset role; set role anon");
  await assert.rejects(q("select * from answers"));
  await assert.rejects(submit("talk01", "익명"));
}
