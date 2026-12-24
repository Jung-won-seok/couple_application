import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, readFile, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { assetFixture } from "./assets-fixture.mjs";
import { assets } from "../lib/server/assets.ts";
import { driveGateway, rangeFor } from "../lib/server/driveGateway.ts";
import { localDriveConfig } from "../lib/server/driveLocal.ts";
import { driveWorker } from "../lib/server/driveWorker.ts";
import { MediaError } from "../lib/server/mediaGuard.ts";
import { transferBlob } from "../lib/mediaTransfer.ts";
import { disk } from "../lib/server/mockMedia.ts";
import { POST } from "../app/api/drive/route.ts";

const hash = (b) => createHash("sha256").update(b).digest("hex");
// FFmpeg lavfi solid blue 32x32 test photograph.
const jpeg = Buffer.from(
  "/9j/4AAQSkZJRgABAgAAAQABAAD//gAQTGF2YzYyLjI4LjEwMwD/2wBDAAgEBAQEBAUFBQUFBQYGBgYGBgYGBgYGBgYHBwcICAgHBwcGBgcHCAgICAkJCQgICAgJCQoKCgwMCwsODg4RERT/xABNAAEBAAAAAAAAAAAAAAAAAAAABwEBAQEAAAAAAAAAAAAAAAAAAAUHEAEAAAAAAAAAAAAAAAAAAAAAEQEAAAAAAAAAAAAAAAAAAAAA/8AAEQgAIAAgAwEiAAIRAAMRAP/aAAwDAQACEQMRAD8AjgDf0oAAAAAB/9k=",
  "base64",
);
const endpoint = "http://127.0.0.1:8792";
const origin = "http://127.0.0.1:3000";
async function fixture(t, overrides = {}) {
  const db = await assetFixture(t, { fullHistory: true });
  const { A, B, room, rpc } = db;
  const root = await mkdtemp(join(tmpdir(), "saitnal-vault-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  let time = Date.now();
  const auth = async (token) => {
    if (token !== A && token !== B) throw new MediaError(401);
    return { room, owner: token, slot: token === A ? 1 : 2 };
  };
  const options = {
    root,
    rpc,
    auth,
    origin,
    endpoint,
    now: () => time,
    uploads: true,
    secret: "d".repeat(64),
    ...(!real
      ? { probe: async () => ({ width: 32, height: 32, duration: 0 }) }
      : {}),
    ...overrides,
  };
  const request = await driveGateway(options);
  const call = (who, body) =>
    request(
      new Request(endpoint + "/control", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + who,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
    );
  const command = (who) => async (body) => {
    const res = await call(who, body);
    const json = await res.json();
    assert.equal(res.status, 200, body.action + " " + JSON.stringify(json));
    return json;
  };
  const send = async (signed, blob) => {
    const res = await request(
      new Request(signed.url, {
        method: "PUT",
        headers: {
          ...signed.headers,
          Origin: origin,
          "Content-Length": String(blob.size),
        },
        body: blob,
      }),
    );
    return { status: res.status, etag: res.headers.get("etag") };
  };
  const upload = async (who, data, mime, id = randomUUID(), put = send) => {
    const result = await transferBlob({
      id,
      mime,
      data: new Blob([data], { type: mime }),
      signal: new AbortController().signal,
      command: command(who),
      put,
    });
    const s = await assets("inspect", { owner: who, id: result.id }, rpc);
    assert.equal(s.hash, hash(data));
    assert.deepEqual(await readFile(await disk(root).original(s)), data);
    await db.attach(s);
    return s;
  };
  const stream = (link, range, method = "GET") =>
    request(
      new Request(link.url, {
        method,
        headers: { origin, ...(range ? { range } : {}) },
      }),
    );
  await command(A)({ action: "connect" });
  return {
    ...db,
    options,
    call,
    command,
    send,
    stream,
    upload,
    advance: (ms) => {
      time += ms;
    },
  };
}
test("Drive stays disabled without explicit isolated settings, bearer, JSON and same origin", async () => {
  const was = process.env.SAITNAL_DRIVE_MOCK;
  try {
    delete process.env.SAITNAL_DRIVE_MOCK;
    assert.throws(() => localDriveConfig(), { status: 503 });
    const request = (headers) =>
      POST(
        new Request(origin + "/api/drive", {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: "{}",
        }),
      );
    assert.equal((await request({})).status, 401);
    assert.equal(
      (
        await request({
          Authorization: "Bearer simulated",
          "sec-fetch-site": "cross-site",
        })
      ).status,
      403,
    );
    assert.equal(
      (await request({ Authorization: "Bearer simulated" })).status,
      503,
    );
  } finally {
    if (was !== undefined) process.env.SAITNAL_DRIVE_MOCK = was;
  }
  assert.deepEqual(rangeFor("bytes=-3", 10), { start: 7, end: 9 });
  assert.deepEqual(rangeFor("bytes=4-", 10), { start: 4, end: 9 });
  for (const range of [
    "bytes=0-1,3-4",
    "bytes=10-",
    "bytes=-0",
    "bytes=3-1",
    "bad",
  ])
    assert.equal(rangeFor(range, 10), null);
});

test("접근 거절과 크기 제한, 위조 차단과 원본 확인 전 보존", async (t) => {
  const f = await fixture(t);
  const { A, B, C, call, command, send } = f;
  const start = {
    action: "start",
    mime: "video/mp4",
    size: 300_000_000,
    id: randomUUID(),
  };
  await f.as(A);
  assert.equal((await f.q("select count(*)::int n from public.media"))[0].n, 0);
  assert.equal((await call(C, start)).status, 401);
  assert.equal((await call(B, { action: "connect" })).status, 403);
  assert.equal((await call(B, start)).status, 403);
  assert.equal((await call(A, { ...start, driveId: "spoof" })).status, 400);
  assert.equal((await call(A, { ...start, size: 2 ** 30 + 1 })).status, 413);
  assert.equal(
    (await call(A, { ...start, mime: "image/jpeg", size: 52428801 })).status,
    413,
  );
  const small = { ...start, id: randomUUID(), mime: "image/jpeg", size: 8 };
  const signed = await command(A)(small);
  assert.equal((await send(signed, new Blob([new Uint8Array(8)]))).status, 200);
  assert.equal((await call(A, { ...small, action: "finish" })).status, 415);
  assert.equal(
    (await call(A, { action: "read", kind: "original", id: signed.id })).status,
    403,
  );
  await command(A)({ action: "abandon", id: small.id, mime: small.mime });
  const worker = await driveWorker(f.options);
  assert.equal((await worker.runOnce()).status, "done");
  assert.equal((await send(signed, new Blob([new Uint8Array(8)]))).status, 409);
});

test("야나의 동의와 사진 원본, 등록 후 임시 파일 정리, 작성자 삭제와 휴지통", async (t) => {
  const f = await fixture(t);
  const { A, B, command, call, stream } = f;
  await command(B)({ action: "consent" });
  const s = await f.upload(B, jpeg, "image/jpeg");
  await command(B)({ action: "revoke" });
  assert.equal(
    (
      await call(B, {
        action: "start",
        mime: s.mime,
        size: s.size,
        id: randomUUID(),
      })
    ).status,
    403,
  );
  const id = s.id;
  const worker = await driveWorker({
    ...f.options,
    encode: async (_, out) => {
      await writeFile(out, jpeg);
      return { bytes: jpeg.length };
    },
  });
  assert.deepEqual(await worker.runOnce(), { job: "stage", status: "done" });
  assert.deepEqual(await worker.runOnce(), { job: "poster", status: "done" });
  assert.equal(await worker.runOnce(), null);
  const link = await command(A)({
    action: "read",
    id,
    kind: "original",
    download: true,
  });
  assert.ok(!JSON.stringify(link).includes(s.driveId));
  const res = await stream(link);
  assert.match(res.headers.get("content-disposition"), /attachment/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), jpeg);
  const remove = { action: "delete", id, confirmed: true };
  assert.equal((await call(A, remove)).status, 403);
  assert.equal((await call(B, { ...remove, confirmed: false })).status, 409);
  await command(B)(remove);
  assert.equal((await stream(link)).status, 403);
  assert.equal((await worker.runOnce()).status, "done");
  assert.equal((await worker.runOnce()).status, "done");
  assert.equal(await worker.runOnce(), null);
  assert.deepEqual(await readdir(join(f.options.root, "slot1-trash")), [
    s.driveId,
  ]);
});

const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const real = [ffmpeg, process.env.FFPROBE_PATH || "ffprobe"].every(
  (bin) =>
    spawnSync(bin, ["-version"], { windowsHide: true, stdio: "ignore" })
      .status === 0,
);
test(
  "합성 4K 동영상, 50MiB 초과 재전송, 원본 검증과 FFmpeg 포스터·구간 재생·접근 만료",
  {
    skip:
      !real &&
      process.env.REQUIRE_FFMPEG !== "1" &&
      "FFmpeg + ffprobe required",
  },
  async (t) => {
    const f = await fixture(t);
    const { A, B, command, stream, status, rpc, db, send, options } = f;
    const input = join(options.root, "source.mp4");
    const made = spawnSync(
      ffmpeg,
      [
        "-v",
        "error",
        "-f",
        "lavfi",
        "-i",
        "testsrc2=size=3840x2160:rate=24:duration=1",
        "-f",
        "lavfi",
        "-i",
        "sine=frequency=440:duration=1",
        "-c:v",
        "libx264",
        "-threads",
        "2",
        "-preset",
        "ultrafast",
        "-c:a",
        "aac",
        input,
      ],
      { windowsHide: true, timeout: 60000 },
    );
    assert.equal(made.status, 0);
    // A standards-compliant MP4 free-space box exercises real multipart IO
    // without spending minutes encoding a long UHD fixture.
    const pad = Buffer.alloc(51 * 1024 * 1024);
    pad.writeUInt32BE(pad.length);
    pad.write("free", 4);
    const data = Buffer.concat([await readFile(input), pad]);
    const before = performance.now();
    let lost = 0;
    const s = await f.upload(
      A,
      data,
      "video/mp4",
      randomUUID(),
      async (signed, blob) => {
        const response = await send(signed, blob);
        return !lost++ ? { status: 0, etag: null } : response;
      },
    );
    const id = s.id;
    assert.equal(lost, Math.ceil(data.length / 8388608) + 1);
    const worker = await driveWorker(options);
    for (const job of ["stage", "poster", "playback"])
      assert.deepEqual(await worker.runOnce(), { job, status: "done" });
    const filled = performance.now();
    const ready = await assets("lookup", { owner: B, id }, rpc);
    assert.ok(ready.poster && ready.playback && ready.plays === 0);
    const read = { action: "read", kind: "playback", id };
    const signed = await command(B)(read);
    const first = await stream(signed, "bytes=0-15");
    assert.equal(first.status, 206);
    assert.ok(Buffer.from(await first.arrayBuffer()).includes("ftyp"));
    const warm = performance.now();
    assert.equal((await stream(signed, null, "HEAD")).status, 200);
    const second = await stream(signed, "bytes=-20");
    assert.equal((await second.arrayBuffer()).byteLength, 20);
    assert.equal((await stream(signed, "bytes=9999999999-")).status, 416);
    await command(B)({ action: "played", id });
    assert.equal((await assets("lookup", { owner: A, id }, rpc)).plays, 1);
    await command(A)({ action: "disconnect" });
    assert.equal((await stream(signed, null, "HEAD")).status, 403);
    assert.equal(
      (await command(B)({ action: "read", kind: "original", id })).status,
      "reconnect",
    );
    await command(A)({ action: "connect" });
    f.advance(300001);
    assert.equal((await stream(signed)).status, 403);
    const fresh = await command(B)(read);
    assert.equal((await stream(fresh, null, "HEAD")).status, 200);
    assert.equal(await worker.runOnce(), null);
    await writeFile(await disk(options.root).original(s), "changed");
    const changed = await f.call(B, { action: "read", kind: "original", id });
    assert.equal(changed.status, 409);
    assert.equal((await changed.json()).error, "original");
    assert.equal(
      (await assets("lookup", { owner: B, id }, rpc)).status,
      "ready",
    );
  },
);
