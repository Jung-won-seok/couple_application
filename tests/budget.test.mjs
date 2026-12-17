import assert from "node:assert/strict";
import { test } from "node:test";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";
import {
  budget,
  BudgetError,
  mockBudgetSnapshot,
} from "../lib/server/budget.ts";

const owner = "10000000-0000-4000-8000-000000000001";
const partner = "10000000-0000-4000-8000-000000000002";
const Gi = 1000000000;

async function setup(t) {
  const engine = new PGlite();
  t.after(() => engine.close());
  await engine.exec(`
  create role anon; create role authenticated; create role service_role bypassrls;
  create schema saitnal_private;
  create table public.members(couple_id uuid,user_id uuid,slot int);
  create table saitnal_private.pair(couple_id uuid,wonseok_id uuid);
  insert into public.members values ('${owner}','${owner}',1),('${owner}','${partner}',2);
  insert into saitnal_private.pair values ('${owner}','${owner}');
  `);
  const migration = await readFile(
    new URL(
      "../supabase/migrations/20261216010000_r2_budget.sql",
      import.meta.url,
    ),
    "utf8",
  );
  // Virtual time is test-only, never an RPC argument accepted by the server.
  await engine.exec(
    migration.replace(
      "clock_timestamp()",
      "current_setting('test.clock')::timestamptz",
    ),
  );
  const now = new Date("2026-11-01T04:30Z");
  const clock = async (iso) => {
    now.setTime(new Date(iso).getTime());
    await engine.query("select set_config('test.clock',$1,false)", [
      now.toISOString(),
    ]);
  };
  await clock(now);
  const rpc = async (operation, input) => {
    try {
      const rows = await engine.query("select public.r2_budget($1,$2) result", [
        operation,
        JSON.stringify(input),
      ]);
      return rows.rows[0].result;
    } catch (e) {
      console.error(e.message, e.where);
      throw e;
    }
  };
  const act = (operation, input) => budget(operation, input, rpc);
  const sync = (overrides = {}) =>
    act("sync", { ...mockBudgetSnapshot(now), ...overrides });
  return { engine, rpc, act, sync, clock };
}

test("미집계·권한 검사, 동시 예약과 중복 요청, 소진 및 삭제 정산", async (t) => {
  const { act, sync, engine } = await setup(t);
  await assert.rejects(act("check", { b: 1 }), { status: 503 });
  await sync({ bytes: 8400000000 });
  await assert.rejects(act("admin", { owner: partner }), { status: 403 });
  assert.equal((await act("admin", { owner })).bytes, 8400000000);
  const jobs = ["first", "second"].map((id) => ({
    id,
    bytes: 400000000,
    a: 3,
    b: 2,
  }));
  const results = await Promise.allSettled(jobs.map((x) => act("reserve", x)));
  assert.deepEqual(
    results.map((x) => x.status),
    ["fulfilled", "rejected"],
  );
  assert.equal(results[1].reason.projected, 9200000000);
  const retry = await act("reserve", jobs[0]);
  assert.equal(retry.reserved, 400000000);
  assert.equal(retry.reservedA, 3);
  const id = jobs[0].id;
  await act("assert", { id, bytes: 100 });
  await assert.rejects(act("assert", { id, bytes: 500000000, a: 1 }), {
    reason: "reservation",
  });
  await act("assert", { id, bytes: 400000000, a: 1 });
  await act("consume", { id, a: 3, b: 1 });
  await act("reserve", jobs[0]);
  const after = await act("status");
  assert.deepEqual(
    [after.a, after.b, after.reservedA, after.reservedB],
    [4, 1, 0, 1],
  );
  await assert.rejects(act("commit", { id, bytes: 400000001 }), {
    reason: "reservation",
  });
  await act("commit", { id, bytes: 350000000, category: "playback" });
  const settled = await act("commit", { id, bytes: 350000000 });
  assert.equal(settled.reserved, 0);
  assert.equal(settled.bytes, 8750000000);
  assert.equal(settled.categories.playback, 350000000);
  assert.equal(settled.reservedB, 0);
  assert.equal((await act("remove", { id })).clearedBytes, 350000000);
  const deleted = await act("remove", { id });
  assert.deepEqual([deleted.bytes, deleted.a, deleted.b], [8400000000, 4, 1]);
  assert.equal(deleted.monthly, Math.floor(8800000000 / 30));
  await engine.exec("set role authenticated");
  await assert.rejects(engine.query("select public.r2_budget('status')"));
  await assert.rejects(engine.query("select * from saitnal_private.r2_holds"));
});

test("저장량, 청구 기간, A·B 경계와 90% 직전 1단위 거절", async (t) => {
  const { rpc, clock } = await setup(t);
  const date = new Date("2026-11-30T12:00Z");
  await clock(date);
  for (const [metric, limit] of Object.entries({
    storage: 10 * Gi,
    monthly: 10 * Gi,
    a: 1e6,
    b: 1e7,
  })) {
    const delta =
      metric === "storage" || metric === "monthly"
        ? { bytes: 1 }
        : { [metric]: 1 };
    for (const v of [
      ...[69, 70, 79, 80, 89, 90, 95, 100].map((p) => (p * limit) / 100),
      0.9 * limit - 1,
      0.9 * limit + 1,
    ]) {
      const account = metric + v;
      const ledger = (op, args = {}) =>
        budget(op, args, (operation, input) =>
          rpc(operation, { ...input, account }),
        );
      const start = await ledger("sync", {
        ...mockBudgetSnapshot(date),
        ...(metric === "storage"
          ? { bytes: v }
          : metric === "monthly"
            ? { peaks: Array(30).fill(v) }
            : { [metric]: v }),
      });
      assert.equal(start.blocked.includes(metric), v >= 0.9 * limit, account);
      const relevant = start.alerts.filter((a) => a.metric === metric);
      assert.deepEqual(
        relevant.map((a) => a.stage),
        v >= limit * 0.9 ? ["blocked"] : v >= limit * 0.8 ? ["warning"] : [],
        account,
      );
      if ((v + 1 >= 0.9 * limit && metric !== "monthly") || v >= 0.9 * limit) {
        await assert.rejects(
          ledger("check", delta),
          { reason: metric },
          account,
        );
      } else await ledger("check", delta);
      if (metric !== "b") await ledger("check", { b: 1 });
      if (metric !== "a") await ledger("check", { a: 1 });
    }
  }
});

test("청구 최고치와 예상치, 큰 요청 거절 뒤 작은 요청 허용, 90% 저장 잠금은 70%에서 해제", async (t) => {
  const { sync, act, clock } = await setup(t);
  await sync({ bytes: 8700000000 });
  for (let i = 0; i < 2; i++)
    await assert.rejects(act("reserve", { id: "large", bytes: 300000000 }), {
      reason: "storage",
      projected: 9000000000,
    });
  assert.equal(
    (await act("status")).alerts.filter(
      (x) => x.stage === "projected" && x.metric === "storage",
    ).length,
    1,
  );
  assert.equal((await act("reserve", { id: "small", bytes: 1 })).reserved, 1);
  await act("release", { id: "small" });
  await sync({ bytes: 7900000000 });
  let s = await sync({ bytes: 9100000000 });
  assert.equal(s.purge, true);
  assert.ok(
    s.alerts.some((e) => e.metric === "storage" && e.stage === "blocked"),
  );
  s = await sync({ bytes: 7000000001 });
  assert.ok(s.blocked.includes("storage"));
  s = await sync({ bytes: 7000000000 });
  assert.ok(!s.blocked.includes("storage"));
  assert.equal(s.purge, false);
  assert.equal(s.monthly, Math.floor(9100000000 / 30));
  assert.ok(
    s.alerts.some((e) => e.stage === "recovered" && e.metric === "storage"),
  );
  s = await sync({ bytes: 9100000000 });
  assert.equal(
    s.alerts.filter((x) => x.metric === "storage" && x.stage === "blocked")
      .length,
    2,
  );
  await sync({ bytes: 0 });
  await clock("2026-11-30T08:20Z");
  const peaks = [...Array(27).fill(9300000000), 9100000000, 9200000000, 0];
  // Yesterday's high-water marks cannot be removed by deleting today's files.
  const needed = 270 * Gi - peaks.reduce((a, b) => a + b);
  assert.ok(needed > 0 && needed < 9 * Gi);
  await sync({ peaks });
  await act("check", { bytes: needed - 1 });
  await assert.rejects(act("check", { bytes: needed }), {
    reason: "forecast",
    projected: 9 * Gi,
  });
  await assert.rejects(act("check", { bytes: needed + 1 }), {
    reason: "forecast",
  });
  const denied = await sync({ bytes: needed, peaks });
  assert.equal(denied.monthly, 9 * Gi);
  await sync({ bytes: 0 });
  await assert.rejects(act("check", { bytes: 1 }), { reason: "monthly" });
  await sync({ bytes: 0, peaks, correction: true });
  await act("check", { bytes: 1 });
});

test("요청별 재시도, 집계 지연·실패와 만료, 기간 변경 후 점유량과 예약 보존", async (t) => {
  const { sync, act, clock } = await setup(t);
  await sync({ a: 899997, b: 8999998 });
  const id = "video";
  await act("reserve", { id, bytes: 1000, a: 2, b: 1 });
  await act("assert", { id, bytes: 1000, a: 1 });
  await act("assert", { id, bytes: 1000, a: 1 });
  await assert.rejects(act("assert", { id, bytes: 1000, a: 1 }), {
    reason: "a",
  });
  await act("consume", { id, b: 1 });
  await assert.rejects(act("consume", { id, b: 1 }), { reason: "b" });
  await act("commit", { id, bytes: 700, category: "poster" });
  await act("reserve", { id: "later", bytes: 500 });
  await act("failed");
  await assert.rejects(act("consume", { b: 1 }), { reason: "unknown" });
  await sync({ bytes: 700 });
  await clock("2026-11-01T04:45Z");
  assert.equal((await act("status")).stale, true);
  await assert.rejects(act("check", { a: 1 }), { status: 503 });
  await clock("2026-11-01T09:00Z");
  let s = await sync({ bytes: 700 });
  assert.deepEqual(
    [s.a, s.b, s.bytes, s.reserved],
    [899999, 8999999, 700, 500],
  );
  assert.ok(s.alerts.some((x) => x.metric === "expired"));
  await assert.rejects(act("assert", { id: "later", bytes: 500 }), {
    reason: "reservation",
  });
  await clock("2026-12-01T01:00Z");
  assert.equal((await act("status")).stale, true);
  s = await sync({ bytes: 700 });
  assert.deepEqual([s.a, s.b, s.bytes, s.reserved], [0, 0, 700, 500]);
  await act("remove", { id: "later" });
  await act("consume", { b: 1 });
  // An observation made before the local GET must include that unreported GET.
  s = await sync({ bytes: 700, b: 100, at: "2026-12-01T01:00:00.000Z" });
  assert.equal(s.b, 100);
  await clock("2026-12-01T01:00:05Z");
  await act("consume", { b: 1 });
  s = await sync({ bytes: 700, b: 100, at: "2026-12-01T01:00:04Z" });
  assert.equal(s.b, 101);
  assert.equal(s.reserved, 0);
  // Mixed account observations must not double count verified in-flight bytes.
  await act("reserve", { id: "pending", bytes: 300, a: 1 });
  await act("assert", { id: "pending", bytes: 300, a: 1 });
  s = await sync({ bytes: 900, baseline: 0 });
  assert.deepEqual([s.stale, s.bytes, s.reserved], [false, 700, 300]);
  s = await sync({ bytes: 1100, baseline: 0 });
  assert.ok(s.stale && s.blocked.includes("unknown"));
  await assert.rejects(act("consume", { a: 1 }), { reason: "unknown" });
  s = await sync({ bytes: 1100, baseline: 100 });
  assert.equal(s.stale, false);
});

test("알 수 없는 요청은 A·B 양쪽에 계상하고 불완전한 다중 버킷 집계는 거절", async () => {
  const { measureR2 } = await import("../lib/server/budget.ts");
  const now = new Date("2026-11-01T14:30Z");
  const config = {
    account: "1".repeat(32),
    token: "fake-test-token",
    buckets: ["album", "other"],
    start: "2026-11-01T00:00Z",
    end: "2026-12-01T00:00Z",
    baseline: 100,
    a: 0,
    b: 0,
  };
  const recent = config.buckets.map((bucketName, i) => ({
    dimensions: { bucketName, datetime: "2026-11-01T14:29Z" },
    max: { payloadSize: 100 + 10 * i, metadataSize: 30 },
  }));
  const ops = [
    "GetObject",
    "HeadObject",
    "PutObject",
    "UploadPart",
    "ListParts",
    "DeleteObject",
    "FutureAction",
  ].map((actionType) => ({ dimensions: { actionType }, sum: { requests: 3 } }));
  const fake = async (url, init) => {
    assert.equal(url, "https://api.cloudflare.com/client/v4/graphql");
    assert.equal(init.redirect, "error");
    assert.ok(!init.body.includes(config.token));
    return Response.json({
      data: { viewer: { accounts: [{ ops, recent, p0: recent }] } },
    });
  };
  const m = await measureR2(config, now, fake);
  assert.deepEqual([m.a, m.b, m.bytes, m.peaks], [12, 9, 270, [270]]);
  recent.pop();
  await assert.rejects(measureR2(config, now, fake), BudgetError);
});
