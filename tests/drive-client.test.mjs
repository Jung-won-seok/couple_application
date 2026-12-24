import assert from "node:assert/strict";
import test from "node:test";
import {
  albumProvider,
  mediaType,
  publishMedia,
  selectUploads,
} from "../lib/upload.ts";
import { driveJob, finishDrive, resumeDrive } from "../lib/driveTransfer.ts";
import {
  transferBlob,
  mediaError,
  StoragePaused,
} from "../lib/mediaTransfer.ts";
import { canRemove, previewPath, drainCleanup } from "../lib/album.ts";
import { translateMessage } from "../lib/messages.ts";
import { coverUpload } from "../lib/coverUpload.ts";

const MiB = 1024 ** 2;
const signal = new AbortController().signal;
const receipt = { id: "verified", path: "pair/yana/drive/verified.mov" };
const sample = new File(["test"], "clip.mov", { type: "video/quicktime" });

test("Drive respects provider selection and respects file, profile and place restrictions", (t) => {
  const env = process.env;
  process.env = {
    ...env,
    NEXT_PUBLIC_SAITNAL_STORAGE: "drive",
    NEXT_PUBLIC_SAITNAL_DRIVE_IMAGE_MIB: "50",
    NEXT_PUBLIC_SAITNAL_DRIVE_VIDEO_MIB: "1024",
  };
  t.after(() => {
    process.env = env;
  });
  assert.equal(albumProvider(), "drive");
  for (const [name, type, max] of [
    ["IMG.heic", "image/heic", 50 * MiB],
    ["IMG.mov", "video/quicktime", 1024 * MiB],
  ]) {
    assert.equal(mediaType({ name, type, size: max }, "drive").mime, type);
    assert.throws(() => mediaType({ name, type, size: max + 1 }, "drive"));
  }
  assert.equal(
    selectUploads([sample], [], "pair", "me", "place", "drive").accepted.length,
    0,
  );
  assert.throws(
    () => coverUpload(sample, "pair", "me", "", {}, {}, "drive"),
    /커플 사진/,
  );
});

test("both authors upload once, no browser poster upload, no placeholder path or fallback", async () => {
  for (const uid of ["wonseok", "yana"]) {
    const [item] = selectUploads(
      [sample],
      [],
      "pair",
      uid,
      "album",
      "drive",
    ).accepted;
    const remote = {
      id: "verified",
      path: "pair/" + uid + "/drive/verified.mov",
    };
    const fakePreview = {
      blob: new Blob(["poster"]),
      width: 720,
      height: 1280,
      duration: 3,
    };
    const calls = [];
    const transport = {
      put: async (path, file) => {
        calls.push(path);
        assert.equal(file, sample);
        return remote;
      },
      register: async (row) => {
        calls.push(row);
      },
    };
    const run = () =>
      publishMedia(item, fakePreview, {}, transport, signal, () => {});
    await run();
    assert.equal(calls.length, 2);
    assert.equal(calls[1].path, remote.path);
    assert.equal(calls[1].thumbnail_path, null);
    assert.equal(previewPath(calls[1]), null);
    assert.equal(
      canRemove({ ...calls[1], author_id: uid }, uid, remote.path),
      false,
    );
    transport.put = async () => undefined;
    await assert.rejects(run(), /검증/);
    assert.equal(calls.length, 2);
    const queue = [{ ...calls[1], author_id: uid, couple_id: "pair" }];
    let deleted = false;
    assert.equal(
      await drainCleanup(
        uid,
        async () => queue,
        async () => {
          deleted = true;
        },
        async () => [],
      ),
      false,
    );
    assert.equal(deleted, false);
  }
});

test("reselecting a suspended transfer checks all bytes without persisting URLs, names or tokens", async (t) => {
  const records = new Map();
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key) => records.get(key),
      setItem: (key, id) => records.set(key, id),
      removeItem: (key) => records.delete(key),
    },
  });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else delete globalThis.localStorage;
  });
  const buffer = new Uint8Array(MiB * 9);
  const get = (uid, id, abort = signal) =>
    resumeDrive(uid, id, sample.type, new File([buffer], "private.mov"), abort);
  const first = crypto.randomUUID(),
    second = crypto.randomUUID();
  assert.equal(await get("yana", first), first);
  assert.equal(await get("yana", second), first);
  assert.equal(driveJob("yana", second), first);
  assert.doesNotMatch(
    JSON.stringify([...records]),
    /private|https|token|grant/i,
  );
  assert.notEqual(await get("wonseok", crypto.randomUUID()), first);
  buffer[MiB * 5] = 1;
  assert.notEqual(await get("yana", crypto.randomUUID()), first);
  buffer[MiB * 5] = 0;
  finishDrive("yana", second);
  finishDrive("yana", first);
  assert.notEqual(await get("yana", crypto.randomUUID()), first);
  await assert.rejects(get("yana", crypto.randomUUID(), AbortSignal.abort()), {
    name: "AbortError",
  });
});

test("51 MiB multipart resumes only missing pieces, retries a lost PUT and stops immediately on quota failure", async () => {
  const sent = [];
  const options = {
    id: "local",
    data: new Blob([new Uint8Array(51 * MiB)]),
    mime: sample.type,
    signal,
    async command(body) {
      if (body.action === "start")
        return {
          ...receipt,
          partSize: 8 * MiB,
          uploadId: "server",
          parts: [{ part: 1, etag: "one" }],
        };
      if (body.action === "part")
        return { url: "part" + body.part, headers: {} };
      assert.equal(body.parts.length, 7);
      assert.equal(body.parts[0].etag, "one");
      return receipt;
    },
    async put({ url }, bytes) {
      sent.push([url, bytes.size]);
      return sent.length === 1 ? { status: 0 } : { status: 200, etag: url };
    },
  };
  assert.deepEqual(await transferBlob(options), receipt);
  assert.deepEqual(
    sent.map(([url]) => url),
    [2, 2, 3, 4, 5, 6, 7].map((n) => "part" + n),
  );
  assert.equal(sent.at(-1)[1], 3 * MiB);
  for (const status of [429, 503, 507]) {
    let count = 0;
    await assert.rejects(
      transferBlob({
        ...options,
        put: async () => {
          count++;
          return { status };
        },
      }),
      StoragePaused,
    );
    assert.equal(count, 1);
  }
});

test("quota and reconnection messages are localized without echoing private server errors", () => {
  assert.match(translateMessage(mediaError(507).message, "ru"), /место/);
  assert.match(translateMessage(mediaError(429).message, "ru"), /лимита/);
  const reconnect = mediaError(503, { error: "reconnect" }).message;
  assert.match(translateMessage(reconnect, "ru"), /Вонсок/);
  const changed = mediaError(409, { error: "original" }).message;
  assert.match(changed, /이전 버전/);
  assert.match(translateMessage(changed, "ru"), /корзины/);
  assert.doesNotMatch(mediaError(429, { reason: "secret" }).message, /secret/);
});

test("Drive stays selected in production with no setting or obsolete settings", (t) => {
  const old = process.env;
  t.after(() => {
    process.env = old;
  });
  process.env = { ...old, NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid" };
  for (const name of ["drive", "supabase", "unknown", ""]) {
    process.env.NEXT_PUBLIC_SAITNAL_STORAGE = name;
    assert.equal(albumProvider(), "drive");
  }
});
test("explicit rollout stages preserve today's private uploads until Drive is enabled", (t) => {
  const old = process.env;
  t.after(() => { process.env = old; });
  process.env = { ...old, NEXT_PUBLIC_SUPABASE_URL: "https://example.invalid" };
  for (const name of ["prepare-drive", "connect-drive"]) {
    process.env.NEXT_PUBLIC_SAITNAL_STORAGE = name;
    assert.equal(albumProvider(), "supabase");
    assert.throws(() => mediaType({ name: "video.mov", size: 51 * MiB, type: "video/quicktime" }, albumProvider()), /50MB/);
  }
  process.env.NEXT_PUBLIC_SAITNAL_STORAGE = "drive";
  delete process.env.SAITNAL_DRIVE_GATEWAY;
  assert.equal(albumProvider(), "drive");
});
test("a pending cloud verification polls finish without sending the file twice", async () => {
  let finishes = 0;
  const r = await transferBlob({
    id: "local",
    mime: sample.type,
    data: sample,
    signal,
    command: async ({ action }) =>
      action === "start"
        ? { ...receipt, done: true, partSize: 0 }
        : ++finishes === 1
          ? { processing: true }
          : receipt,
  });
  assert.equal(finishes, 2);
  assert.deepEqual(r, receipt);
});
