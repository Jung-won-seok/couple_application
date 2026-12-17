import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { randomUUID, randomBytes, createPublicKey, verify } from "node:crypto";
import { runInNewContext } from "node:vm";
import { channelSettings, dispatchAlerts } from "../lib/server/alerts.ts";
import { POST } from "../app/api/storage/route.ts";

test("알림 제공자가 응답하지 않아도 다른 채널은 정상 동작하고 비밀값은 노출하지 않아요", async () => {
  const owner = randomUUID(),
    event = randomUUID();
  const env = {
    SAITNAL_ALERT_DELIVERY: "enabled",
    SAITNAL_ALERT_FROM: "test@example.invalid",
    SAITNAL_ALERT_EMAIL: "admin@example.invalid",
    RESEND_API_KEY: "fake",
    SAITNAL_PUSH_CONTACT: "mailto:admin@example.invalid",
    SAITNAL_PUSH_SEAL_KEY: randomBytes(32).toString("base64url"),
    SAITNAL_PUSH_VAPID_PRIVATE: randomBytes(32).toString("base64url"),
  };
  const endpoint = "https://web.push.apple.com/mock-device";
  const claims = new Set();
  const outcomes = {};
  let registered;
  const rpc = async (operation, input) => {
    if (operation === "subscribe") {
      registered = input;
      return { subscribed: true, delivery: [] };
    }
    if (operation === "claim") {
      if (claims.has(input.channel)) return null;
      claims.add(input.channel);
      return {
        id: event,
        token: randomUUID(),
        stage: "blocked",
        sealed: registered.sealed,
      };
    }
    assert.equal(operation, "finish");
    outcomes[input.channel] = input.result;
    return true;
  };
  for (const value of [
    "http://127.0.0.1/admin",
    "https://web.push.apple.com@evil.invalid/device",
    "https://web.push.apple.com.invalid/secret",
  ])
    await assert.rejects(channelSettings(rpc, owner, "subscribe", value, env));
  const channels = await channelSettings(
    rpc,
    owner,
    "subscribe",
    endpoint,
    env,
  );
  assert.equal(channels.subscribed, true);
  assert.equal(channels.email, true);
  assert.doesNotMatch(JSON.stringify(registered), /apple|mock-device/);
  assert.doesNotMatch(
    JSON.stringify(channels),
    /apple|fake|example.invalid|token|sealed/,
  );
  assert.deepEqual(await dispatchAlerts(rpc, {}, () => assert.fail()), {
    sent: 0,
    failed: 0,
  });
  assert.deepEqual(
    await dispatchAlerts(rpc, { ...env, SAITNAL_DRIVE_MOCK: "1" }, () =>
      assert.fail(),
    ),
    {
      sent: 0,
      failed: 0,
    },
  );
  const requests = [];
  const failures = await dispatchAlerts(rpc, env, async (url, init) => {
    requests.push([url, init]);
    if (url === endpoint) return new Response("", { status: 410 });
    throw Error("mock email timeout");
  });
  assert.deepEqual(failures, { sent: 0, failed: 2 });
  assert.deepEqual(outcomes, { email: "retry", push: "gone" });
  const mail = requests.find(
    ([url]) => url === "https://api.resend.com/emails",
  )[1];
  assert.equal(mail.headers["Idempotency-Key"], "saitnal-storage/" + event);
  assert.doesNotMatch(mail.body, /mock-device|https:|fake/);
  const push = requests.find(([url]) => url === endpoint)[1];
  assert.equal(push.body, undefined);
  assert.equal(push.redirect, "error");
  const [head, body, sig] = push.headers.Authorization.split(",")[0]
    .replace("vapid t=", "")
    .split(".");
  const key = Buffer.from(channels.pushKey, "base64url");
  const pub = createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: key.subarray(1, 33).toString("base64url"),
      y: key.subarray(33).toString("base64url"),
    },
  });
  assert.equal(
    JSON.parse(Buffer.from(body, "base64url")).aud,
    "https://web.push.apple.com",
  );
  assert.equal(
    verify(
      "sha256",
      Buffer.from(head + "." + body),
      { key: pub, dsaEncoding: "ieee-p1363" },
      Buffer.from(sig, "base64url"),
    ),
    true,
  );
  claims.clear();
  const second = await dispatchAlerts(
    rpc,
    env,
    async (url) => new Response("", { status: url === endpoint ? 201 : 200 }),
  );
  assert.deepEqual(second, { sent: 2, failed: 0 });
});

test("잠금 화면은 미디어와 서명 URL 및 푸시 본문을 표시하지 않아요", async () => {
  const handlers = {};
  const shown = [];
  runInNewContext(
    await readFile(new URL("../public/sw.js", import.meta.url), "utf8"),
    {
      self: {
        navigator: { language: "ru" },
        addEventListener: (name, cb) => {
          handlers[name] = cb;
        },
        registration: { showNotification: async (...args) => shown.push(args) },
      },
    },
  );
  let waiter;
  handlers.push({
    data: { body: "private.jpg", url: "https://mock.invalid/?token=private" },
    waitUntil: (p) => {
      waiter = p;
    },
  });
  await waiter;
  assert.equal(shown.length, 1);
  assert.match(shown[0][1].body, /хранилища/);
  assert.doesNotMatch(JSON.stringify(shown), /private|https|token/);
});

test("관리 API는 사용자와 DB의 원석 권한을 확인하고 임의 작업을 거절해요", async (t) => {
  const site = "https://local.test";
  const owner = randomUUID(),
    partner = randomUUID(),
    room = randomUUID();
  const env = {
    NEXT_PUBLIC_SUPABASE_URL: site,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "test-anon",
    SUPABASE_SERVICE_ROLE_KEY: "test-server",
  };
  const saved = {};
  for (const [key, value] of Object.entries(env)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  let admin = true,
    checked = 0;
  t.mock.method(globalThis, "fetch", async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.url);
    const bearer = new Headers(init.headers).get("authorization");
    const isOwner = bearer === "Bearer owner";
    assert.equal(url.origin, site);
    if (url.pathname === "/auth/v1/user")
      return Response.json({ id: isOwner ? owner : partner });
    if (url.pathname === "/rest/v1/members")
      return Response.json([{ couple_id: room, slot: isOwner ? 1 : 2 }]);
    assert.equal(bearer, "Bearer test-server");
    const body = JSON.parse(init.body);
    assert.equal(body.input.owner, owner);
    if (url.pathname === "/rest/v1/rpc/r2_budget") {
      assert.equal(body.operation, "admin");
      checked++;
      return Response.json(
        admin
          ? { ok: true, snapshot: { bytes: 100 } }
          : { ok: false, reason: "admin" },
      );
    }
    assert.equal(url.pathname, "/rest/v1/rpc/storage_alerts");
    return Response.json({ delivery: [], subscribed: false });
  });
  const post = (who, body, site = "same-origin") =>
    POST(
      new Request("https://local.test/api/storage", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "sec-fetch-site": site,
          ...(who ? { Authorization: "Bearer " + who } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
  assert.equal((await post(null, { action: "status" })).status, 401);
  assert.equal(
    (await post("owner", { action: "clean" }, "cross-site")).status,
    403,
  );
  assert.equal(
    (await post("owner", { action: "status", owner: partner })).status,
    400,
  );
  assert.equal((await post("owner", { action: "claim" })).status, 400);
  for (const action of [
    "status",
    "refresh",
    "clean",
    "subscribe",
    "unsubscribe",
  ])
    assert.equal((await post("partner", { action })).status, 403);
  assert.equal(checked, 0);
  admin = false;
  assert.equal((await post("owner", { action: "clean" })).status, 403);
  admin = true;
  const result = await post("owner", { action: "status" });
  assert.equal(result.status, 200);
  assert.match(result.headers.get("cache-control"), /no-store/);
  assert.equal((await result.json()).snapshot.bytes, 100);
  assert.equal(checked, 2);
});
