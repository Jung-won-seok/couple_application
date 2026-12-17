import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm, readFile, writeFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { assetFixture } from "./assets-fixture.mjs";
import { assets } from "../lib/server/assets.ts";
import { budget, mockBudgetSnapshot } from "../lib/server/budget.ts";
import { driveGateway, rangeFor } from "../lib/server/driveGateway.ts";
import { localDriveConfig } from "../lib/server/driveLocal.ts";
import { hybridWorker } from "../lib/server/hybrid.ts";
import { MediaError } from "../lib/server/r2.ts";
import { transferBlob } from "../lib/r2Transfer.ts";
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
async function fixture(t, bytes = 0, overrides = {}) {
  const db = await assetFixture(t, { budget: true });
  const { A, B, room, rpc } = db;
  const ledger = async (action, input) => {
    await db.service();
    return (
      await db.q("select public.r2_budget($1,$2::jsonb) result", [
        action,
        JSON.stringify(input),
      ])
    )[0].result;
  };
  const sync = (overrides = {}) =>
    budget("sync", { ...mockBudgetSnapshot(), bytes, ...overrides }, ledger);
  await sync();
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
    ledger,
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
      provider: "drive",
      id,
      mime,
      data: new Blob([data], { type: mime }),
      thumbnail: false,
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
  const status = () => budget("status", {}, ledger);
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
    status,
    sync,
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

test("서명 전 9GB 거절과 작은 작업 허용, 위조 차단과 원본 확인 전 보존", async (t) => {
  const f = await fixture(t, 8_700_000_000);
  const { A, B, C, call, command, send } = f;
  const start = {
    action: "start",
    mime: "video/mp4",
    size: 300_000_000,
    id: randomUUID(),
  };
  const denied = await call(A, start);
  assert.equal(denied.status, 429);
  const reason = await denied.json();
  assert.equal(reason.projected, 9_000_000_000);
  assert.equal(reason.url, undefined);
  assert.equal((await f.status()).reserved, 0);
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
  assert.equal((await f.status()).bytes, 8_700_000_008);
  assert.equal(
    (await call(A, { action: "read", kind: "original", id: signed.id })).status,
    403,
  );
  await command(A)({ action: "abandon", id: small.id, mime: small.mime });
  const worker = await hybridWorker(f.options);
  assert.equal((await worker.runOnce()).status, "done");
  assert.equal((await f.status()).bytes, 8_700_000_000);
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
  const worker = await hybridWorker({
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
  assert.equal((await f.status()).bytes, 0);
});

test("80%에서 자동 인코딩만 보류하고 정확히 90%가 될 재생 요청은 큐 등록 전에 막는다", async (t) => {
  const max = 300_000_000;
  const probe = async () => ({
    width: 1280,
    height: 720,
    duration: (max - 262144) / 312500,
  });
  const f = await fixture(t, 0, { probe });
  const { A, B, command, call, sync, rpc } = f;
  await sync({ a: 800_000 });
  const s = await f.upload(
    A,
    Buffer.from("000000186674797069736f6d00000000", "hex"),
    "video/mp4",
  );
  const worker = await hybridWorker({
    ...f.options,
    encode: async (_, out) => {
      await writeFile(out, jpeg);
      return { bytes: jpeg.length };
    },
  });
  assert.equal((await worker.runOnce()).job, "stage");
  assert.equal((await worker.runOnce()).job, "poster");
  assert.equal(await worker.runOnce(), null);
  const id = s.id;
  assert.equal((await command(B)({ action: "lookup", id })).status, "stored");
  await sync({ bytes: 8_700_000_000 });
  const reject = await call(B, { action: "enqueue", id });
  assert.equal(reject.status, 429);
  assert.equal((await reject.json()).projected, 9_000_000_000);
  assert.equal(await assets("claim", {}, rpc), null);
  await sync({ bytes: 6_000_000_000 });
  assert.equal(
    (await command(B)({ action: "enqueue", id })).status,
    "preparing",
  );
  const broken = await hybridWorker({
    ...f.options,
    encode: async () => {
      throw Error("synthetic failure");
    },
  });
  assert.equal((await broken.runOnce()).status, "failed");
  assert.equal((await f.status()).reserved, 0);
  const original = await command(B)({ action: "read", kind: "original", id });
  assert.equal((await f.stream(original, null, "HEAD")).status, 200);
});

test("작은 모의 저장소에서 80%부터 70%까지 정리하고, 재시작 뒤 보호 중인 영상과 포스터를 보존한다", async (t) => {
  const probe = async () => ({ width: 1280, height: 720, duration: 1 });
  const f = await fixture(t, 0, { probe });
  const { A, B, options, rpc, db } = f;
  const simulated = Buffer.from("000000186674797069736f6d00000000", "hex");
  const encode = async (_, out, kind) => {
    const bytes = kind === "poster" ? 100 : 1_000;
    await writeFile(out, Buffer.alloc(bytes));
    return { bytes };
  };
  const worker = await hybridWorker({ ...options, encode });
  const ids = [];
  for (let i = 0; i < 3; i++) {
    const s = await f.upload(A, simulated, "video/mp4");
    ids.push(s.id);
    for (const job of ["stage", "poster", "playback"])
      assert.deepEqual(await worker.runOnce(), { job, status: "done" });
  }
  await db.exec(
    "reset role;update saitnal_private.drive_receipts set play_until=now()-interval '1 second'",
  );
  await assets("lease", { owner: B, id: ids[0] }, rpc);
  // 10 kB test account, using the production worker's byte scale for its
  // status view only. Physical files and the actual removal ledger stay tiny.
  await f.sync({ bytes: 8_000 });
  const ledger = async (action, input) => {
    const result = await options.ledger(action, input);
    if (action === "status") {
      result.snapshot.purge = result.snapshot.bytes >= 8_000;
      result.snapshot.bytes *= 1_000_000;
    }
    return result;
  };
  const restarted = await hybridWorker({ ...options, ledger });
  assert.equal(await restarted.clean(), 1_000);
  assert.equal((await f.status()).bytes, 7_000);
  assert.equal(await restarted.clean(), 0);
  const states = await Promise.all(
    ids.map((id) => assets("lookup", { owner: B, id }, rpc)),
  );
  assert.deepEqual(
    states.map((s) => s.status),
    ["ready", "evicted", "ready"],
  );
  for (const state of states) {
    assert.ok(state.poster);
    assert.deepEqual(
      await readFile(await disk(options.root).original(state)),
      simulated,
    );
  }
});

const ffmpeg = process.env.FFMPEG_PATH || "ffmpeg";
const real = [ffmpeg, process.env.FFPROBE_PATH || "ffprobe"].every(
  (bin) =>
    spawnSync(bin, ["-version"], { windowsHide: true, stdio: "ignore" })
      .status === 0,
);
test(
  "합성 4K 동영상, 50MiB 초과 재전송, 원본 검증과 FFmpeg 캐시·구간 재생·정리·재생성",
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
    assert.equal((await status()).bytes, data.length);
    assert.equal(lost, Math.ceil(data.length / 8388608) + 1);
    const worker = await hybridWorker(options);
    for (const job of ["stage", "poster", "playback"])
      assert.deepEqual(await worker.runOnce(), { job, status: "done" });
    const filled = performance.now();
    const ready = await assets("lookup", { owner: B, id }, rpc);
    assert.ok(ready.poster && ready.playback && ready.plays === 0);
    const read = { action: "read", kind: "playback", id };
    const signed = await command(B)(read);
    const oldB = (await status()).b;
    const first = await stream(signed, "bytes=0-15");
    assert.equal(first.status, 206);
    assert.ok(Buffer.from(await first.arrayBuffer()).includes("ftyp"));
    const warm = performance.now();
    assert.equal((await stream(signed, null, "HEAD")).status, 200);
    const second = await stream(signed, "bytes=-20");
    assert.equal((await second.arrayBuffer()).byteLength, 20);
    assert.equal((await stream(signed, "bytes=9999999999-")).status, 416);
    assert.equal((await status()).b, oldB + 4);
    await command(B)({ action: "played", id });
    assert.equal((await assets("lookup", { owner: A, id }, rpc)).plays, 1);
    await command(A)({ action: "disconnect" });
    assert.equal((await stream(signed, null, "HEAD")).status, 200);
    assert.equal(
      (await command(B)({ action: "read", kind: "original", id })).status,
      "reconnect",
    );
    await f.sync({ bytes: 8_100_000_000 });
    assert.equal(await worker.clean(), 0);
    await command(A)({ action: "connect" });
    assert.equal(await worker.clean(), 0);
    f.advance(300001);
    assert.equal((await stream(signed)).status, 403);
    const unprotect = () =>
      db.exec(
        "reset role; update saitnal_private.drive_receipts set play_until=now()-interval '1 second'",
      );
    await unprotect();
    assert.equal(await worker.clean(), ready.playback.bytes);
    const evicted = await assets("lookup", { owner: B, id }, rpc);
    assert.equal(evicted.status, "evicted");
    assert.equal(evicted.poster.key, ready.poster.key);
    const cold = performance.now();
    await Promise.all(
      [A, B].map((who) => command(who)({ action: "enqueue", id })),
    );
    assert.deepEqual(await worker.runOnce(), {
      job: "playback",
      status: "done",
    });
    assert.equal(await worker.runOnce(), null);
    const next = await command(B)(read);
    const firstAgain = await stream(next, "bytes=0-15");
    assert.equal(firstAgain.status, 206);
    await firstAgain.arrayBuffer();
    t.diagnostic(
      JSON.stringify({
        uploadAndEncodeMs: Math.round(filled - before),
        warmMs: Math.round(warm - filled),
        regenerateMs: Math.round(performance.now() - cold),
        bytes: data.length,
      }),
    );
    await unprotect();
    await writeFile(await disk(options.root).original(s), "changed");
    const changed = await f.call(B, { action: "read", kind: "original", id });
    assert.equal(changed.status, 409);
    assert.equal((await changed.json()).error, "original");
    assert.equal(await worker.clean(), 0);
    assert.equal(
      (await assets("lookup", { owner: B, id }, rpc)).status,
      "ready",
    );
    await f.sync({ bytes: 8_100_000_000, b: 9_000_000 });
    assert.equal((await stream(next, null, "HEAD")).status, 429);
    assert.equal((await f.call(A, read)).status, 429);
  },
);
