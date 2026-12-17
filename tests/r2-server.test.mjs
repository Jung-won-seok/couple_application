import { once } from "node:events";
import { createRelayServer } from "../scripts/r2-relay.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { before, beforeEach, afterEach, after, test } from "node:test";
import { assetFixture } from "./assets-fixture.mjs";
import { relay } from "../lib/server/r2Relay.ts";
import { budget, mockBudgetSnapshot } from "../lib/server/budget.ts";
import { POST } from "../app/api/media/route.ts";
import { transferBlob } from "../lib/r2Transfer.ts";
import { matchesMedia } from "../lib/server/r2.ts";

// Never read live project settings or let a request leave the test process.
let fixture, room, owner, partner;
before(async () => {
  fixture = await assetFixture({ after() {} }, { budget: true });
  ({ room, A: owner, B: partner } = fixture);
});
after(async () => fixture?.db.close());
beforeEach(async () => {
  await fixture.db.exec("begin;set role service_role");
  const snapshot = { ...mockBudgetSnapshot(), account: config.R2_ACCOUNT_ID };
  await fixture.q("select public.r2_budget('sync',$1)", [
    JSON.stringify(snapshot),
  ]);
});
afterEach(async () => fixture.db.exec("rollback"));
const bucket = "local-album";
const config = {
  NEXT_PUBLIC_SUPABASE_URL: "https://project.example.test",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "public-test",
  NEXT_PUBLIC_SAITNAL_STORAGE: "r2",
  NEXT_PUBLIC_SAITNAL_R2_VIDEO_MIB: "1024",
  NEXT_PUBLIC_SAITNAL_R2_IMAGE_MIB: "50",
  SAITNAL_LOGIN_SECRET: "2".repeat(64),
  SUPABASE_SERVICE_ROLE_KEY: "server-test",
  R2_RELAY_URL: "https://private-relay.example.test",
  R2_RELAY_ALLOW_ORIGIN: "https://saitnal.example.test",
  R2_RELAY_SECRET: "f".repeat(64),
  R2_ACCOUNT_ID: "a".repeat(32),
  R2_BUCKET: bucket,
  R2_ACCESS_KEY_ID: "TESTACCESS",
  R2_SECRET_ACCESS_KEY: "fake-test-credential",
};
const mib = 1024 * 1024;
const marker = '"0123456789abcdef0123456789abcdef"';
const rawUploadId = "test/shared=+/upload";
const mp4 = Buffer.from("000000186674797069736f6d00000200", "hex");
const jpeg = Buffer.from("ffd8ffe000104a46494600", "hex");

async function post(body, token = owner) {
  return POST(
    new Request("https://saitnal.example.test/api/media", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(body),
    }),
  );
}
async function command(body) {
  const result = await post(body);
  assert.equal(
    result.status,
    200,
    body.action + " failed, HTTP " + result.status,
  );
  assert.equal(result.headers.get("Cache-Control"), "private, no-store");
  return result.json();
}

function mock(t) {
  Object.assign(process.env, config);
  const state = {
    objects: new Map(),
    parts: new Map(),
    verified: [],
    removed: [],
    error: null,
    physical: [],
  };
  const nil = (status) => new Response(null, { status });
  const json = (obj) => Response.json(obj);
  const stage = (path) => "/" + bucket + "/pending/" + path;
  const permanent = (path) => "/" + bucket + "/" + path;
  async function database(url, headers, body) {
    const user = headers.get("authorization")?.slice(7);
    const endpoint = url.pathname.split("/").at(-1);
    const id = url.searchParams.get("id")?.slice(3);
    if (endpoint === "user")
      return user === "invalid" ? nil(401) : json({ id: user });
    if (endpoint === "members")
      return json(
        [owner, partner].includes(user)
          ? [{ couple_id: room, slot: user === owner ? 1 : 2 }]
          : [],
      );
    if (endpoint === "media")
      return json(state.live?.id === id ? [state.live] : []);
    if (endpoint === "media_cleanup")
      return json(
        user === owner && state.queue?.id === id ? [state.queue] : [],
      );
    assert.equal(headers.get("apikey"), config.SUPABASE_SERVICE_ROLE_KEY);
    const payload = JSON.parse(body);
    switch (endpoint) {
      case "r2_transfer_lease":
        return json(
          (
            await fixture.q("select public.r2_transfer_lease($1) result", [
              JSON.stringify(payload.item),
            ])
          )[0].result,
        );
      case "r2_budget":
        return json(
          (
            await fixture.q("select public.r2_budget($1,$2) result", [
              payload.operation,
              JSON.stringify(payload.input),
            ])
          )[0].result,
        );
      case "r2_upload_state":
        return json(
          payload.owner_id !== owner
            ? "denied"
            : state.closed
              ? "closed"
              : state.live
                ? "active"
                : "open",
        );
      case "verify_r2_upload":
        if (state.cancelDuringCommit) {
          state.closed = true;
          return json(false);
        }
        state.verified.push(payload.item);
        return json(true);
      case "r2_abandon_upload":
        if (state.live) return json(false);
        state.closed = true;
        state.queue = { id: payload.media_id, path: payload.original_path };
        return json(true);
      case "ack_r2_cleanup":
        assert.equal(payload.original_path, state.queue.path);
        assert.equal(
          state.objects.has(permanent(payload.original_path)),
          false,
        );
        state.queue = null;
        return json(true);
      default:
        throw new Error("unexpected endpoint " + endpoint);
    }
  }
  async function storage(url, method, headers, body) {
    assert.equal(
      url.hostname,
      config.R2_ACCOUNT_ID + ".r2.cloudflarestorage.com",
    );
    assert.match(
      headers.get("authorization"),
      /^AWS4-HMAC-SHA256 Credential=TESTACCESS\//,
    );
    state.physical.push({ method, query: url.search, headers });
    const key = url.pathname;
    const item = state.objects.get(key);
    const query = url.searchParams;
    if ((method === "PUT" && !query.has("uploadId")) || query.has("uploads"))
      assert.equal(headers.get("x-amz-storage-class"), "STANDARD");
    if (query.has("uploadId")) assert.equal(query.get("uploadId"), rawUploadId);
    if (method === "PUT" && !headers.has("x-amz-copy-source")) {
      assert.equal(headers.get("x-amz-content-sha256"), "UNSIGNED-PAYLOAD");
      if (item && !query.has("uploadId")) return nil(412);
      assert.ok(body instanceof ReadableStream);
      let size = 0;
      let bytes;
      for await (const chunk of body) {
        if (!size) bytes = Buffer.from(chunk.subarray(0, 256));
        size += chunk.byteLength;
      }
      assert.equal(size, Number(headers.get("content-length")));
      if (query.has("uploadId"))
        state.parts.set(Number(query.get("partNumber")), size);
      else {
        assert.equal(headers.get("if-none-match"), "*");
        state.objects.set(key, {
          mime: headers.get("content-type"),
          size,
          bytes,
        });
      }
      return new Response(null, { headers: { etag: marker } });
    }
    if (method === "POST" && query.has("uploads")) {
      return new Response(
        "<InitiateMultipartUploadResult><UploadId>" +
          rawUploadId +
          "</UploadId></InitiateMultipartUploadResult>",
      );
    }
    if (method === "GET" && query.has("uploadId")) {
      const parts = Array.from(state.parts)
        .map(
          ([p, size]) =>
            "<Part><PartNumber>" +
            p +
            "</PartNumber><ETag>" +
            marker.replaceAll('"', "&quot;") +
            "</ETag><Size>" +
            size +
            "</Size></Part>",
        )
        .join("");
      return new Response("<ListPartsResult>" + parts + "</ListPartsResult>");
    }
    if (method === "POST" && query.has("uploadId")) {
      assert.equal(headers.get("if-none-match"), "*");
      assert.equal(body.split("<Part>").length - 1, state.parts.size);
      state.objects.set(key, {
        bytes: mp4,
        size: [...state.parts.values()].reduce((a, b) => a + b, 0),
        mime: "video/mp4",
      });
      return new Response(
        "<CompleteMultipartUploadResult><ETag>" +
          marker +
          "</ETag></CompleteMultipartUploadResult>",
      );
    }
    if (method === "DELETE") {
      if (state.failDelete) return nil(502);
      if (query.has("uploadId")) state.parts.clear();
      else state.objects.delete(key);
      state.removed.push(key);
      return nil(204);
    }
    if (method === "HEAD")
      return item
        ? new Response(null, {
            headers: {
              etag: marker,
              "content-type": item.mime,
              "content-length": String(item.size),
            },
          })
        : nil(404);
    if (method === "GET") {
      if (!item) return nil(404);
      if (!headers.has("if-match")) {
        const range = headers.get("range");
        const segment = range ? item.bytes.slice(1, 4) : item.bytes;
        const h = {
          "content-type": item.mime,
          "content-length": String(segment.length),
          "accept-ranges": "bytes",
        };
        if (range) {
          assert.equal(range, "bytes=1-3");
          h["content-range"] = "bytes 1-3/" + item.size;
        }
        return new Response(segment, { status: range ? 206 : 200, headers: h });
      }
      assert.equal(headers.get("range"), "bytes=0-255");
      assert.equal(headers.get("if-match"), marker);
      const sample = Buffer.alloc(Math.min(256, item.size));
      item.bytes.copy(sample);
      return new Response(sample, { status: 206 });
    }
    assert.equal(method, "PUT");
    assert.equal(headers.get("cf-copy-destination-if-none-match"), "*");
    assert.equal(headers.get("x-amz-copy-source-if-match"), marker);
    assert.equal(headers.get("x-amz-metadata-directive"), "REPLACE");
    assert.equal(headers.get("cache-control"), "private, no-store");
    assert.equal(item, undefined);
    state.objects.set(key, state.objects.get(headers.get("x-amz-copy-source")));
    return new Response(
      "<CopyObjectResult><ETag>" + marker + "</ETag></CopyObjectResult>",
    );
  }
  t.mock.method(globalThis, "fetch", async (input, init) => {
    try {
      const url = new URL(input.url ?? input);
      const headers = new Headers(init.headers);
      if (url.origin === config.NEXT_PUBLIC_SUPABASE_URL)
        return await database(url, headers, init.body);
      return await storage(url, init.method, headers, init.body);
    } catch (error) {
      state.error = error;
      throw error;
    }
  });
  t.after(() => {
    if (state.error) throw state.error;
  });
  return Object.assign(state, { stage, permanent });
}

async function upload(signed, data) {
  const res = await relay(
    new Request(signed.url, {
      method: "PUT",
      headers: {
        ...signed.headers,
        "Content-Length": String(data.size),
        Origin: config.R2_RELAY_ALLOW_ORIGIN,
      },
      body: data,
    }),
  );
  return { status: res.status, etag: res.headers.get("etag") };
}

test("R2 route rejects unbound accounts, missing configuration, forged keys and excessive requests", async (t) => {
  const s = mock(t);
  const body = {
    action: "start",
    id: randomUUID(),
    mime: "image/jpeg",
    size: 10,
  };
  assert.equal((await post(body, "")).status, 401);
  assert.equal((await post(body, randomUUID())).status, 403);
  assert.equal((await post({ ...body, size: 50 * mib + 1 })).status, 413);
  assert.equal(
    (await post({ ...body, mime: "video/mp4", size: 1024 * mib + 1 })).status,
    413,
  );
  assert.equal((await post({ ...body, mime: "image/svg+xml" })).status, 415);
  assert.equal((await post({ ...body, id: "../other" })).status, 400);
  assert.equal(
    (await post({ ...body, oversized: "x".repeat(40_000) })).status,
    413,
  );
  assert.equal(
    (
      await post({
        ...body,
        action: "read",
        path: room + "/" + owner + "/r2/" + body.id + ".jpg",
      })
    ).status,
    403,
  );
  process.env.R2_BUCKET = "";
  assert.equal((await post(body)).status, 503);
  assert.equal(s.objects.size, 0);
});

test("single upload, thumbnail and original use the same opaque server ID and never attest spoofed bytes", async (t) => {
  const s = mock(t);
  const item = { id: randomUUID(), mime: "image/jpeg", size: jpeg.length };
  assert.equal(
    (
      await post({
        ...item,
        action: "start",
        author_id: partner,
        path: "unrelated",
      })
    ).status,
    403,
  );
  const session = await command({ ...item, action: "start" });
  assert.notEqual(session.id, item.id);
  assert.equal(
    session.path,
    [room, owner, "r2", session.id + ".jpg"].join("/"),
  );
  assert.equal(new URL(session.url).origin, config.R2_RELAY_URL);
  assert.equal(new URL(session.url).pathname, "/v1/media");
  assert.ok(!session.url.includes("X-Amz-") && !session.url.includes(owner));
  assert.equal((await upload(session, new Blob([jpeg]))).status, 200);
  s.objects.set(s.stage(session.path), {
    bytes: Buffer.from("malformed"),
    size: jpeg.length,
    mime: item.mime,
  });
  assert.equal((await post({ ...item, action: "finish" })).status, 415);
  assert.equal(s.verified.length, 0);
  s.objects.set(s.stage(session.path), {
    bytes: jpeg,
    size: jpeg.length,
    mime: item.mime,
  });
  assert.equal(
    (await post({ ...item, size: 100, action: "finish" })).status,
    409,
  );
  const receipt = await command({ ...item, action: "finish" });
  assert.deepEqual(await command({ ...item, action: "finish" }), receipt);
  assert.equal(s.objects.size, 1);
  const thumb = { ...item, originalMime: item.mime, thumbnail: true };
  const ts = await command({ ...thumb, action: "start" });
  assert.equal(ts.id, receipt.id);
  assert.equal(ts.path, receipt.path.replace(".jpg", ".thumb.jpg"));
  s.objects.set(s.stage(ts.path), {
    bytes: jpeg,
    size: jpeg.length,
    mime: item.mime,
  });
  await command({ ...thumb, action: "finish" });
  assert.equal(s.objects.size, 2);
  assert.equal(s.verified.at(-1).path, ts.path);
  s.live = { ...s.verified[0], thumbnail_path: ts.path };
  process.env.NEXT_PUBLIC_SAITNAL_STORAGE = "supabase";
  const read = { action: "read", id: receipt.id, download: true };
  const signed = await (await post(read, partner)).json();
  assert.ok(
    signed.expires > Date.now() && signed.expires <= Date.now() + 600_000,
  );
  const streamed = await relay(new Request(signed.url));
  assert.equal(streamed.status, 200);
  assert.match(streamed.headers.get("content-disposition"), /^attachment/);
  assert.deepEqual(Buffer.from(await streamed.arrayBuffer()), jpeg);
  assert.equal(
    (
      await post(
        { ...read, path: receipt.path.replace(".jpg", ".mov") },
        partner,
      )
    ).status,
    403,
  );
  assert.equal(
    (await post({ action: "cleanup", id: receipt.id }, partner)).status,
    403,
  );
  assert.equal((await post({ action: "cleanup", id: receipt.id })).status, 403);
  assert.equal(s.removed.filter((p) => !p.includes("/pending/")).length, 0);
  s.closed = true;
  s.queue = s.live;
  s.live = null;
  s.failDelete = true;
  assert.equal((await post({ action: "cleanup", id: receipt.id })).status, 502);
  assert.ok(s.queue);
  s.failDelete = false;
  for (let i = 0; i < 2; i++)
    await command({ action: "cleanup", id: receipt.id });
  assert.equal(s.objects.size, 0);
  assert.equal(s.queue, null);
});

test("a 51 MiB video resumes at the first missing part and a multipart session is bound to its owner, key and size", async (t) => {
  const s = mock(t);
  const id = randomUUID(),
    size = 51 * mib;
  const data = new Blob([mp4, new Uint8Array(size - mp4.length)], {
    type: "video/mp4",
  });
  let uploadId,
    offline = true;
  const history = [];
  const args = {
    id,
    mime: data.type,
    data,
    thumbnail: false,
    command,
    signal: new AbortController().signal,
    remember: (ticket) => {
      uploadId = ticket;
    },
    put: async (signed, slice) => {
      assert.ok(!signed.url.includes("uploadId"));
      const part = s.parts.size + 1;
      history.push(part);
      if (part === 3 && offline) return { status: 502 };
      return upload(signed, slice);
    },
  };
  await assert.rejects(transferBlob(args));
  assert.equal(s.verified.length, 0);
  const partial = {
    action: "part",
    id,
    size,
    mime: data.type,
    part: 3,
    uploadId,
  };
  assert.equal((await post({ ...partial, id: randomUUID() })).status, 403);
  assert.equal((await post({ ...partial, size: size - 1 })).status, 403);
  assert.equal((await post({ ...partial, part: 9 })).status, 400);
  offline = false;
  const r = await transferBlob({ ...args, uploadId });
  assert.deepEqual(history, [1, 2, 3, 3, 3, 3, 4, 5, 6, 7]);
  assert.ok(
    s.physical.some((p) =>
      /uploadId=test%2Fshared%3D%2B%2Fupload/.test(p.query),
    ),
  );
  assert.equal(s.verified[0].file_size, size);
  assert.equal(s.verified[0].path, r.path);
  assert.equal(s.objects.size, 1);
});

test("cancellation wins a race with finalization and stale writes cannot restore a deleted file", async (t) => {
  const s = mock(t);
  const item = { id: randomUUID(), mime: "image/jpeg", size: jpeg.length };
  const start = await command({ action: "start", ...item });
  s.objects.set(s.stage(start.path), {
    bytes: jpeg,
    size: jpeg.length,
    mime: item.mime,
  });
  s.cancelDuringCommit = true;
  assert.equal((await post({ ...item, action: "finish" })).status, 409);
  assert.ok(!s.objects.has(s.permanent(start.path)));
  await command({ ...item, action: "abandon" });
  assert.equal(s.objects.size, 0);
  assert.equal((await post({ ...item, action: "start" })).status, 409);
});

test("abandon aborts the exact multipart upload and does not erase an already registered item", async (t) => {
  const s = mock(t);
  const source = { id: randomUUID(), mime: "video/mp4", size: 1024 * mib };
  const { id, path, uploadId } = await command({ action: "start", ...source });
  s.parts.set(1, 8 * mib);
  const abort = {
    action: "abandon",
    id: source.id,
    mime: source.mime,
    uploadId,
  };
  assert.equal((await post({ ...abort, id: randomUUID() })).status, 403);
  assert.equal(s.parts.size, 1);
  await command(abort);
  assert.equal(s.parts.size, 0);
  assert.equal(s.queue, null);
  assert.ok(s.closed);
  s.closed = false;
  s.live = {
    id,
    path,
    mime: source.mime,
    file_size: source.size,
    author_id: owner,
  };
  s.objects.set(s.permanent(path), {
    bytes: mp4,
    size: source.size,
    mime: source.mime,
  });
  await command(abort);
  assert.ok(s.objects.has(s.permanent(path)));
  assert.equal((await command({ action: "start", ...source })).done, true);
});

test("an old R2 video can receive its missing thumbnail after new uploads switch back to Supabase", async (t) => {
  const s = mock(t);
  process.env.NEXT_PUBLIC_SAITNAL_STORAGE = "supabase";
  const thumb = {
    id: randomUUID(),
    mime: "image/jpeg",
    size: jpeg.length,
    thumbnail: true,
    legacy: true,
  };
  const start = { ...thumb, action: "start" };
  assert.equal((await post(start)).status, 403);
  s.live = { id: thumb.id, author_id: owner };
  assert.equal((await post(start, partner)).status, 403);
  const session = await command(start);
  assert.equal(session.id, thumb.id);
  assert.equal(
    session.path,
    room + "/" + owner + "/r2/" + thumb.id + ".thumb.jpg",
  );
  s.objects.set(s.stage(session.path), {
    bytes: jpeg,
    size: thumb.size,
    mime: thumb.mime,
  });
  await command({ ...thumb, action: "finish" });
  assert.equal(s.verified[0].id, thumb.id);
  assert.equal(s.verified[0].path, session.path);
  assert.equal(
    (await post({ ...start, legacy: false, thumbnail: false })).status,
    503,
  );
});

test("content signatures distinguish QuickTime, MP4, HEIC and unsupported formats", () => {
  const brand = (name) => Buffer.from("....ftyp" + name);
  assert.equal(matchesMedia(brand("qt  "), "video/quicktime"), true);
  assert.equal(matchesMedia(brand("isom"), "video/mp4"), true);
  assert.equal(matchesMedia(brand("heic"), "image/heic"), true);
  assert.equal(matchesMedia(brand("heic"), "video/mp4"), false);
  assert.equal(matchesMedia(Buffer.from("<html>"), "image/jpeg"), false);
});

test("exact 90% including the pending/copy overlap blocks before any R2 call and a smaller retry is allowed", async (t) => {
  const s = mock(t);
  await budget("sync", { ...mockBudgetSnapshot(), bytes: 8_700_000_000 });
  const body = {
    action: "start",
    id: randomUUID(),
    mime: "video/mp4",
    size: 150_000_000,
  };
  const rejected = await post(body);
  assert.equal(rejected.status, 507);
  assert.deepEqual(await rejected.json(), {
    reason: "storage",
    projected: 9_000_000_000,
  });
  assert.equal(s.physical.length, 0);
  assert.equal((await budget("status")).reserved, 0);
  const ok = await command({ ...body, size: 100 });
  assert.equal((await budget("status")).reserved, 200);
  assert.equal((await command({ ...body, size: 100 })).id, ok.id);
  assert.equal((await budget("status")).reserved, 200);
  assert.equal((await post({ ...body, size: 101 })).status, 409);
  assert.equal((await budget("status")).reserved, 200);
});

test("physical PUT repeats consume A, every Range and HEAD consumes B even on the same playback grant", async (t) => {
  const s = mock(t);
  const item = { mime: "image/jpeg", id: randomUUID(), size: jpeg.length };
  const session = await command({ ...item, action: "start" });
  assert.equal((await upload(session, new Blob([jpeg.slice(1)]))).status, 413);
  assert.equal((await budget("status")).a, 0);
  assert.equal((await upload(session, new Blob([jpeg]))).status, 200);
  assert.equal((await upload(session, new Blob([jpeg]))).status, 412);
  assert.equal((await budget("status")).a, 2);
  const { id } = await command({ ...item, action: "finish" });
  s.live = s.verified[0];
  const snap = await budget("status");
  assert.equal(snap.bytes, jpeg.length);
  assert.equal(snap.reserved, 0);
  assert.equal(snap.a, 3);
  assert.equal(snap.b, 8);
  assert.equal((await upload(session, new Blob([jpeg]))).status, 403);
  const { url } = await command({ action: "read", id });
  assert.equal((await budget("status")).b, snap.b);
  assert.equal((await relay(new Request(url, { method: "HEAD" }))).status, 200);
  for (let i = 0; i < 2; i++) {
    const range = await relay(
      new Request(url, { headers: { Range: "bytes=1-3" } }),
    );
    assert.equal(range.status, 206);
    assert.equal(
      range.headers.get("Content-Range"),
      "bytes 1-3/" + jpeg.length,
    );
    assert.equal(range.headers.get("cache-control"), "private, no-store");
    assert.deepEqual(Buffer.from(await range.arrayBuffer()), jpeg.slice(1, 4));
  }
  assert.equal((await budget("status")).b, snap.b + 3);
  assert.equal(
    (await relay(new Request(url, { headers: { Range: "bytes=1-2,4-5" } })))
      .status,
    416,
  );
  assert.equal(
    (
      await relay(
        new Request(url, {
          headers: { Origin: "https://outside.example.test" },
        }),
      )
    ).status,
    403,
  );
  const tampered = url.replace("?grant=", "?grant=xxx");
  assert.equal((await relay(new Request(tampered))).status, 403);
  await budget("sync", { ...mockBudgetSnapshot(), b: 8_999_999 });
  const physical = s.physical.length;
  assert.equal((await relay(new Request(url))).status, 507);
  assert.equal((await post({ action: "read", id })).status, 507);
  assert.equal(s.physical.length, physical);
});

test("failed quota sync and external Class A changes invalidate new work and previously issued grants", async (t) => {
  const s = mock(t);
  const body = {
    action: "start",
    id: randomUUID(),
    mime: "image/jpeg",
    size: jpeg.length,
  };
  const session = await command(body);
  const before = s.physical.length;
  const [out] = await fixture.q("select public.r2_budget('sync',$1) result", [
    JSON.stringify({
      ...mockBudgetSnapshot(),
      account: config.R2_ACCOUNT_ID,
      a: 900_000,
    }),
  ]);
  assert.ok(out.result.ok);
  assert.equal((await upload(session, new Blob([jpeg]))).status, 507);
  await budget("failed");
  assert.equal((await post({ ...body, id: randomUUID() })).status, 507);
  assert.equal(s.physical.length, before);
  assert.equal((await budget("status")).reserved, 2 * jpeg.length);
});

test("lease SQL rejects concurrent owners, anonymous or client calls and never grants access to private upload state", async () => {
  const { q, as, service } = fixture;
  const item = {
    operation: "acquire",
    owner,
    id: randomUUID(),
    lease: randomUUID(),
  };
  const call = async (update = {}) =>
    (
      await q("select public.r2_transfer_lease($1) result", [
        JSON.stringify({ ...item, ...update }),
      ])
    )[0].result;
  assert.ok(await call());
  assert.equal(await call({ lease: randomUUID() }), null);
  assert.equal(await call({ owner: partner }), null);
  assert.ok(await call({ operation: "release" }));
  assert.ok(await call({ lease: randomUUID() }));
  await as(owner);
  await fixture.db.exec("savepoint client");
  await assert.rejects(call(), /permission denied/);
  await fixture.db.exec("rollback to client");
  await assert.rejects(
    q("select * from saitnal_private.r2_transfer_leases"),
    /permission denied/,
  );
  await fixture.db.exec("rollback to client;set role anon");
  await assert.rejects(call(), /permission denied/);
  await fixture.db.exec("rollback to client");
  await service();
});

test("actual loopback Node server streams a PUT and a 206 response with opaque grants, renewed after expiry", async (t) => {
  const realFetch = globalThis.fetch;
  const s = mock(t);
  const server = createRelayServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const local = (url) =>
    "http://127.0.0.1:" +
    server.address().port +
    "/v1/media" +
    new URL(url).search;
  const item = { id: randomUUID(), mime: "image/jpeg", size: jpeg.length };
  const session = await command({ ...item, action: "start" });
  const preflight = await realFetch(local(session.url), {
    method: "OPTIONS",
    headers: { Origin: config.R2_RELAY_ALLOW_ORIGIN },
  });
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get("access-control-allow-origin"),
    config.R2_RELAY_ALLOW_ORIGIN,
  );
  const put = await realFetch(local(session.url), {
    method: "PUT",
    headers: session.headers,
    body: jpeg,
  });
  assert.equal(put.status, 200);
  assert.equal(put.headers.get("etag"), marker);
  const { id } = await command({ ...item, action: "finish" });
  s.live = s.verified[0];
  const grant = await command({ action: "read", id });
  const play = (url) =>
    realFetch(local(url), { headers: { range: "bytes=1-3" } });
  const response = await play(grant.url);
  assert.equal(response.status, 206);
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), jpeg.slice(1, 4));
  const clock = t.mock.method(Date, "now", () => grant.expires + 1);
  assert.equal((await play(grant.url)).status, 403);
  clock.mock.restore();
  const renewal = await command({ action: "read", id });
  assert.notEqual(renewal.url, grant.url);
  assert.equal((await play(renewal.url)).status, 206);
  s.live = null;
  assert.equal((await play(renewal.url)).status, 403);
});

test("missing relay settings never issue direct grants, high usage pauses background poster work", async (t) => {
  const s = mock(t);
  const item = {
    id: randomUUID(),
    mime: "image/jpeg",
    size: jpeg.length,
    action: "start",
  };
  process.env.R2_RELAY_SECRET = "";
  assert.equal((await post(item)).status, 503);
  assert.equal(s.physical.length, 0);
  process.env.R2_RELAY_SECRET = config.R2_RELAY_SECRET;
  s.live = { id: item.id, author_id: owner };
  await budget("sync", { ...mockBudgetSnapshot(), a: 800000 });
  const result = await post({ ...item, legacy: true, thumbnail: true });
  assert.equal(result.status, 507);
  assert.equal((await result.json()).reason, "preview-paused");
  assert.equal(s.physical.length, 0);
});
