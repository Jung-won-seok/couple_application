import test from "node:test";
import { coverUpload } from "../lib/coverUpload.ts";
import assert from "node:assert/strict";
import {
  albumProvider,
  mediaLimit,
  mediaType,
  publishMedia,
  selectUploads,
} from "../lib/upload.ts";
import { drainCleanup } from "../lib/album.ts";
import { transferBlob, isR2, waitForNetwork } from "../lib/r2Transfer.ts";
import { originalFile, shareableSize } from "../lib/mediaExport.ts";

const MiB = 1024 ** 2;

test("R2 cover keeps one verified album item across network and profile retries", async () => {
  const file = new File(["jpg"], "cover.jpg", { type: "image/jpeg" });
  const calls = [],
    receipts = [];
  const transport = {
    async put(key) {
      calls.push(key);
      return { id: "remote", path: "pair/me/r2/remote.jpg" };
    },
    async register(row) {
      receipts.push(row);
      if (receipts.length === 1) throw Error("disconnected");
    },
  };
  const events = [];
  const lifecycle = {
    startTransfer() {
      events.push("start");
    },
    finishTransfer() {
      events.push("finish");
    },
    async abandonTransfer() {
      events.push("abandon");
    },
  };
  const job = coverUpload(
    file,
    "pair",
    "me",
    "2026-12-15",
    transport,
    lifecycle,
  );
  await assert.rejects(job.save(), /disconnected/);
  const [a, b] = await Promise.all([job.save(), job.save()]);
  assert.equal(a, "pair/me/r2/remote.jpg");
  assert.equal(a, b);
  assert.equal(await job.save(), a);
  await job.dispose();
  assert.deepEqual(events, ["start", "start", "finish"]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0], calls[1]);
  assert.equal(receipts.length, 2);
  assert.deepEqual(receipts[0], receipts[1]);
  assert.equal(receipts[0].id, "remote");
  assert.throws(
    () =>
      coverUpload(
        new File(["video"], "fake.heic", { type: "video/mp4" }),
        "pair",
        "me",
        "2026-12-15",
        transport,
        lifecycle,
      ),
    /커플 사진/,
  );
  const failed = coverUpload(
    file,
    "pair",
    "me",
    "2026-12-15",
    {
      ...transport,
      async put() {
        throw Error("network");
      },
    },
    lifecycle,
  );
  await assert.rejects(failed.save(), /network/);
  await failed.dispose();
  assert.deepEqual(events.slice(-2), ["start", "abandon"]);
});
const receipt = { id: "remote", path: "pair/me/r2/remote.mov" };
const local = {
  id: "local",
  mime: "video/quicktime",
  thumbnail: false,
  signal: new AbortController().signal,
  data: new Blob(["abcdef"]),
};

test("new R2 destinations and limits leave legacy and profile upload behavior intact", (t) => {
  const previous = process.env;
  t.after(() => {
    process.env = previous;
  });
  process.env = { ...previous };
  for (const key of ["STORAGE", "R2_IMAGE_MIB", "R2_VIDEO_MIB"])
    delete process.env["NEXT_PUBLIC_SAITNAL_" + key];
  assert.equal(albumProvider(), "supabase");
  const video = { name: "trip.mov", type: "video/quicktime", size: 51 * MiB };
  process.env.NEXT_PUBLIC_SAITNAL_STORAGE = "r2";
  assert.equal(albumProvider(), "r2");
  assert.equal(mediaLimit(video.type, "r2"), 1024 * MiB);
  assert.equal(mediaLimit("image/jpeg", "r2"), 50 * MiB);
  assert.throws(() => mediaType(video), /50MB/);
  assert.throws(() => mediaType({ ...video, size: 1024 * MiB + 1 }, "r2"));
  const selected = selectUploads(
    [video],
    [],
    "pair",
    "me",
    "album",
    albumProvider(),
  );
  assert.equal(isR2(selected.accepted[0].path), true);
  assert.equal(
    selectUploads([video], [], "pair", "me", "place", albumProvider()).accepted
      .length,
    0,
  );
  process.env.NEXT_PUBLIC_SAITNAL_R2_IMAGE_MIB = "20";
  process.env.NEXT_PUBLIC_SAITNAL_R2_VIDEO_MIB = "250";
  assert.equal(mediaLimit("image/heic", "r2"), 20 * MiB);
  assert.equal(mediaLimit("video/mp4", "r2"), 250 * MiB);
  process.env.NEXT_PUBLIC_SAITNAL_STORAGE = "supabase";
  assert.equal(isR2(selected.accepted[0].path), true);
  assert.equal(isR2("pair/me/video.mov"), false);
});

test("register saves verified remote references while the local job stays retryable", async () => {
  const original = { ...local, path: "pair/me/r2/local.mov", file: local.data };
  const poster = {
    blob: new Blob(["jpeg"]),
    width: 720,
    height: 480,
    duration: 4,
  };
  let row;
  await publishMedia(
    original,
    poster,
    { day: "2026-12-15", favorite: true, plan_id: "date" },
    {
      put: async (path) =>
        path.endsWith(".thumb.jpg")
          ? { ...receipt, path: "pair/me/r2/remote.thumb.jpg" }
          : receipt,
      register: async (record) => {
        row = record;
      },
    },
    local.signal,
    () => {},
  );
  assert.equal(row.id, receipt.id);
  assert.equal(row.path, receipt.path);
  assert.equal(row.thumbnail_path, "pair/me/r2/remote.thumb.jpg");
  assert.equal(row.plan_id, "date");
  assert.equal(row.favorite, true);
  assert.equal(original.id, "local");
});

test("a signed PUT lost its first response and still needs server verification", async () => {
  const actions = [];
  const command = async (body) => {
    actions.push(body.action);
    return body.action === "start"
      ? {
          ...receipt,
          partSize: 0,
          url: "signed",
          headers: { "if-none-match": "*" },
        }
      : receipt;
  };
  const put = async ({ headers }) => {
    assert.equal(headers["if-none-match"], "*");
    return { status: 412 };
  };
  assert.deepEqual(await transferBlob({ ...local, command, put }), receipt);
  assert.deepEqual(actions, ["start", "finish"]);
  await assert.rejects(
    transferBlob({
      ...local,
      put,
      command: async (body) =>
        body.action === "finish"
          ? { ...receipt, id: "another" }
          : command(body),
    }),
  );
});

test("expired part gets one fresh signature, cancellation stops before finish", async () => {
  const actions = [],
    bytes = [],
    progress = [];
  const command = async (body) => {
    actions.push(body.action);
    if (body.action === "start")
      return { ...receipt, partSize: 3, uploadId: "ticket" };
    if (body.action === "part") return { url: "signed-" + body.part };
    assert.deepEqual(body.parts, [
      { part: 1, etag: "a" },
      { part: 2, etag: "b" },
    ]);
    return receipt;
  };
  const put = async ({ url }, blob, signal, report) => {
    bytes.push(await blob.text());
    report(blob.size);
    if (bytes.length === 2) return { status: 403 };
    return { status: 200, etag: url === "signed-1" ? "a" : "b" };
  };
  await transferBlob({
    ...local,
    put,
    command,
    progress: (n) => progress.push(n),
  });
  assert.deepEqual(bytes, ["abc", "def", "def"]);
  assert.deepEqual(progress, [50, 100]);
  assert.deepEqual(actions, ["start", "part", "part", "part", "finish"]);
  const cancel = new AbortController();
  actions.length = 0;
  await assert.rejects(
    transferBlob({
      ...local,
      command,
      signal: cancel.signal,
      put: async () => {
        cancel.abort();
        return { status: 200, etag: "a" };
      },
    }),
    { name: "AbortError" },
  );
  assert.deepEqual(actions, ["start", "part"]);
});

test("offline wait continues on reconnect and also accepts cancellation", async (t) => {
  const target = new EventTarget();
  globalThis.window = target;
  Object.defineProperty(navigator, "onLine", {
    configurable: true,
    value: false,
  });
  t.after(() => {
    delete globalThis.window;
    delete navigator.onLine;
  });
  const controller = new AbortController();
  const waiting = waitForNetwork(controller.signal);
  target.dispatchEvent(new Event("online"));
  await waiting;
  const canceled = waitForNetwork(controller.signal);
  controller.abort();
  await assert.rejects(canceled, { name: "AbortError" });
});

test("mixed deletion routes R2 only to the server and retries without deleting unrelated originals", async () => {
  const meta = { author_id: "me", couple_id: "pair", thumbnail_path: null };
  let queue = [
    { ...meta, ...receipt },
    { ...meta, id: "old", path: "pair/me/old.jpg" },
  ];
  const calls = [];
  const run = () =>
    drainCleanup(
      "me",
      async () => queue,
      async (paths) => calls.push(paths),
      async (ids) => {
        queue = queue.filter((job) => !ids.includes(job.id));
        return ids;
      },
      async (id) => {
        calls.push(id);
        if (calls.length === 2) throw Error("offline");
        queue = [];
      },
    );
  assert.equal(await run(), false);
  assert.equal(await run(), true);
  assert.deepEqual(calls, [["pair/me/old.jpg"], "remote", "remote"]);
  queue = [{ ...meta, ...receipt, thumbnail_path: "pair/me/local.thumb.jpg" }];
  assert.equal(await run(), false);
  assert.equal(calls.length, 3);
});

test("iOS export shares an actual original file and avoids buffering huge or unknown sizes", async (t) => {
  assert.equal(shareableSize(51 * MiB), false);
  const mock = t.mock.method(globalThis, "fetch", async (_url, options) => {
    assert.equal(options.cache, "no-store");
    assert.equal(options.credentials, "omit");
    return new Response("jpeg", { headers: { "content-length": "4" } });
  });
  const get = () =>
    originalFile("private", "photo.jpg", "image/jpeg", local.signal);
  const file = await get();
  assert.equal(file.name, "photo.jpg");
  assert.equal(await file.text(), "jpeg");
  assert.equal(file.type, "image/jpeg");
  for (const headers of [{}, { "content-length": String(51 * MiB) }]) {
    mock.mock.mockImplementation(async () => new Response("skip", { headers }));
    assert.equal(await get(), null);
  }
});
