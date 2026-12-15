import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { POST } from "../app/api/media/route.ts";
import { transferBlob } from "../lib/r2Transfer.ts";
import { matchesMedia, r2Store } from "../lib/server/r2.ts";

// Never read live project settings or let a request leave the test process.
const room = randomUUID(),
  owner = randomUUID(),
  partner = randomUUID();
const bucket = "local-album";
const config = {
  NEXT_PUBLIC_SUPABASE_URL: "https://project.example.test",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "public-test",
  NEXT_PUBLIC_SAITNAL_STORAGE: "r2",
  NEXT_PUBLIC_SAITNAL_R2_VIDEO_MIB: "1024",
  NEXT_PUBLIC_SAITNAL_R2_IMAGE_MIB: "50",
  SAITNAL_LOGIN_SECRET: "2".repeat(64),
  SUPABASE_SERVICE_ROLE_KEY: "server-test",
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
  };
  const nil = (status) => new Response(null, { status });
  const json = (obj) => Response.json(obj);
  const stage = (path) => "/" + bucket + "/pending/" + path;
  const permanent = (path) => "/" + bucket + "/" + path;
  function database(url, headers, body) {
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
  function storage(url, method, headers, body) {
    assert.equal(
      url.hostname,
      config.R2_ACCOUNT_ID + ".r2.cloudflarestorage.com",
    );
    assert.match(
      headers.get("authorization"),
      /^AWS4-HMAC-SHA256 Credential=TESTACCESS\//,
    );
    const key = url.pathname;
    const item = state.objects.get(key);
    const query = url.searchParams;
    if (query.has("uploadId")) assert.equal(query.get("uploadId"), rawUploadId);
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
        return database(url, headers, init.body);
      return storage(url, init.method, headers, init.body);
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
  const session = await command({
    ...item,
    action: "start",
    author_id: partner,
    path: "unrelated",
  });
  assert.notEqual(session.id, item.id);
  assert.equal(
    session.path,
    [room, owner, "r2", session.id + ".jpg"].join("/"),
  );
  assert.equal(session.headers["if-none-match"], "*");
  assert.equal(new URL(session.url).pathname, s.stage(session.path));
  assert.equal(
    new URL(session.url).searchParams.get("X-Amz-SignedHeaders"),
    "content-length;content-type;host;if-none-match",
  );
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
  const read = { action: "read", path: receipt.path, download: true };
  const signed = await (await post(read, partner)).json();
  assert.ok(
    signed.expires > Date.now() && signed.expires <= Date.now() + 600_000,
  );
  assert.match(
    new URL(signed.url).searchParams.get("response-content-disposition"),
    /^attachment/,
  );
  assert.equal(
    (await post({ ...read, path: read.path.replace(".jpg", ".mov") }, partner))
      .status,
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
    put: async ({ url }, slice) => {
      const params = new URL(url).searchParams;
      assert.equal(params.get("uploadId"), rawUploadId);
      const part = Number(params.get("partNumber"));
      history.push(part);
      if (part === 3 && offline) return { status: 502 };
      s.parts.set(part, slice.size);
      return { status: 200, etag: marker };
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

test("R2 query signing encodes multipart IDs with RFC 3986 canonical escaping", (t) => {
  mock(t);
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2026-12-15T01:02:03Z"),
  });
  const { url } = r2Store().direct(
    "PUT",
    "pending/x",
    { uploadId: rawUploadId, partNumber: "1" },
    { "content-type": "video/mp4" },
    8 * mib,
  );
  assert.match(
    url,
    /uploadId=test%2Fshared%3D%2B%2Fupload&X-Amz-Signature=[a-f0-9]{64}$/,
  );
  // Fixed vector generated separately with Python urllib.parse and hmac.
  assert.equal(
    new URL(url).searchParams.get("X-Amz-Signature"),
    "88da06fe9eea0cb7c484b8286d485bc4049e3573ffcda15f1745d14fe34ae171",
  );
  assert.ok(!url.includes(config.R2_SECRET_ACCESS_KEY));
});
