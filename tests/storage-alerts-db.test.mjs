import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { PGlite } from "@electric-sql/pglite";

test("알림은 원석에게만 공개하고 예약된 알림을 한 번씩 발송해요", async (t) => {
  const db = new PGlite();
  t.after(() => db.close());
  const owner = randomUUID(),
    partner = randomUUID();
  await db.exec(`create role anon;create role authenticated;create role service_role bypassrls;
    create schema saitnal_private;
    create table public.members(couple_id uuid,user_id uuid,slot int);
    create table saitnal_private.pair(couple_id uuid,wonseok_id uuid);
    insert into public.members values('${owner}','${owner}',1),('${owner}','${partner}',2);
    insert into saitnal_private.pair values('${owner}','${owner}');`);
  for (const migration of [
    "20261216010000_r2_budget.sql",
    "20261216040000_storage_alerts.sql",
  ])
    await db.exec(
      await readFile(
        new URL("../supabase/migrations/" + migration, import.meta.url),
        "utf8",
      ),
    );
  const rpc = async (operation, input = {}) =>
    (
      await db.query("select public.storage_alerts($1,$2) result", [
        operation,
        JSON.stringify({ account: "local", ...input }),
      ])
    ).rows[0].result;
  const admin = { owner };
  await db.exec("set role authenticated");
  await assert.rejects(rpc("status", admin));
  await assert.rejects(db.query("select * from saitnal_private.storage_phone"));
  await db.exec("reset role;set role service_role");
  await assert.rejects(rpc("status", { owner: partner }));
  const device = {
    owner,
    sealed: "x".repeat(100),
    fingerprint: "a".repeat(64),
  };
  assert.equal((await rpc("subscribe", device)).subscribed, true);
  await db.exec(`reset role;
    insert into saitnal_private.r2_alerts(account,metric,stage,at,value)
      values ('local','storage','blocked',clock_timestamp(),9100000000),
             ('other','storage','blocked',clock_timestamp(),9400000000);
    set role service_role`);
  const push = { channel: "push" },
    email = { channel: "email" };
  const [one, two] = await Promise.all([
    rpc("claim", push),
    rpc("claim", push),
  ]);
  assert.equal(two, null);
  assert.equal(one.sealed, device.sealed);
  const mail = await rpc("claim", email);
  assert.equal(mail.sealed, null);
  assert.equal(mail.id, one.id);
  assert.equal(
    await rpc("finish", {
      ...mail,
      ...email,
      token: randomUUID(),
      result: "sent",
    }),
    false,
  );
  assert.equal(
    await rpc("finish", { ...mail, ...email, result: "retry" }),
    true,
  );
  assert.equal(await rpc("claim", email), null);
  assert.equal(await rpc("finish", { ...one, ...push, result: "gone" }), true);
  const status = await rpc("status", admin);
  assert.equal(status.subscribed, false);
  assert.deepEqual(status.delivery.map((x) => x.result).sort(), [
    "failed",
    "retry",
  ]);
  assert.doesNotMatch(JSON.stringify(status), /sealed|fingerprint|token/);
  await db.exec(
    `reset role;update saitnal_private.storage_delivery set retry_at=now()-interval '1 minute';set role service_role`,
  );
  const retry = await rpc("claim", email);
  assert.equal(retry.id, mail.id);
  assert.notEqual(retry.token, mail.token);
  await rpc("finish", { ...retry, ...email, result: "sent" });
  assert.equal(await rpc("claim", email), null);
  assert.equal(await rpc("claim", push), null);
  assert.equal(
    (await rpc("status", admin)).delivery.filter((d) => d.result === "sent")
      .length,
    1,
  );
});
