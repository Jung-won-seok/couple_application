import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile, readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createHash, randomUUID } from "node:crypto";
import { googleDrive, scope } from "../lib/server/googleDrive.ts";
import { driveGateway } from "../lib/server/driveGateway.ts";
import { driveWorker } from "../lib/server/driveWorker.ts";
import { assetFixture } from "./assets-fixture.mjs";

const hash = (b) => createHash("sha256").update(b).digest("hex");
const endpoint = "https://drive.example.org",
  origin = "https://saitnal.example.org";
async function sandbox(t) {
  const root = await mkdtemp(join(tmpdir(), "saitnal-google-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const db = await assetFixture(t, { fullHistory: true });
  const { room, A, B, rpc } = db;
  const files = new Map();
  const state = {
    owner: "owner-first",
    challenge: "",
    refreshed: 0,
    uploaded: 0,
    offset: 0,
    fail: false,
  };
  const auth = async (token) => ({
    slot: token === A ? 1 : 2,
    owner: token,
    room,
  });
  const send = async (uri, init) => {
    const url = new URL(uri),
      path = url.pathname;
    assert.equal(init.redirect, "manual");
    if (url.host === "oauth2.googleapis.com") {
      if (path === "/revoke") return Response.json({});
      assert.equal(path, "/token");
      if (init.body.has("code")) {
        assert.equal(
          init.body.get("redirect_uri"),
          endpoint + "/oauth/callback",
        );
        assert.equal(
          createHash("sha256")
            .update(init.body.get("code_verifier"))
            .digest("base64url"),
          state.challenge,
        );
      } else state.refreshed++;
      return Response.json({
        access_token: "test-access",
        refresh_token: "test-refresh-private",
        scope,
        expires_in: 3600,
      });
    }
    assert.equal(url.origin, "https://www.googleapis.com");
    assert.equal(init.headers.Authorization, "Bearer test-access");
    if (path.endsWith("/about"))
      return Response.json({
        user: { permissionId: state.owner },
        storageQuota: { limit: "5000000000000", usage: "12345" },
      });
    if (path.endsWith("/generateIds"))
      return Response.json({ ids: [randomUUID()] });
    if (init.method === "POST") {
      const meta = JSON.parse(init.body);
      const item = {
        ...meta,
        owners: [{ permissionId: state.owner }],
        shared: false,
        ownedByMe: true,
        trashed: false,
      };
      if (path === "/upload/drive/v3/files") {
        state.uploaded++;
        state.session = item;
        state.chunks = [];
        return new Response(null, {
          headers: { location: uri + "&upload_id=private-session" },
        });
      }
      assert.equal(path, "/drive/v3/files");
      assert.equal(meta.mimeType, "application/vnd.google-apps.folder");
      files.set(meta.id, item);
      return Response.json(item);
    }
    if (init.method === "PUT") {
      assert.equal(url.searchParams.get("upload_id"), "private-session");
      const total = Number(init.headers["Content-Range"].split("/")[1]);
      if (init.body) {
        if (state.fail && state.chunks.length) {
          state.fail = false;
          throw Error("interrupted");
        }
        state.chunks.push(init.body);
      } else state.offset = Buffer.concat(state.chunks).length;
      const data = Buffer.concat(state.chunks);
      if (data.length < total)
        return new Response(null, {
          status: 308,
          headers: { Range: "bytes=0-" + (data.length - 1) },
        });
      assert.equal(data.length, total);
      const item = {
        ...state.session,
        size: String(total),
        sha256Checksum: hash(data),
        data,
      };
      files.set(item.id, item);
      return Response.json({ id: item.id });
    }
    const item = files.get(path.split("/").at(-1));
    if (!item) return new Response(null, { status: 404 });
    if (init.method === "PATCH") Object.assign(item, JSON.parse(init.body));
    if (url.searchParams.get("alt") === "media") {
      const range = init.headers.Range;
      if (!range) return new Response(item.data);
      const [a, b] = range.slice(6).split("-").map(Number);
      return new Response(item.data.subarray(a, b + 1), {
        status: 206,
        headers: { "Content-Range": "bytes " + a + "-" + b + "/" + item.size },
      });
    }
    return Response.json({ ...item, data: undefined });
  };
  const opts = {
    client: "synthetic",
    secret: "synthetic",
    encryption: "c".repeat(64),
    send,
    root,
    endpoint,
    origin,
  };
  const cloud = googleDrive(opts);
  const config = {
    ...opts,
    auth,
    rpc,
    cloud,
    secret: "e".repeat(64),
    uploads: true,
    probe: async () => ({ width: 40, height: 40, duration: 0 }),
  };
  const handle = await driveGateway(config);
  const call = (who, body) =>
    handle(
      new Request(endpoint + "/control", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + who,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      }),
    );
  const launch = async () => {
    const { url } = await (await call(A, { action: "connect" })).json();
    const start = await handle(new Request(url));
    const redirect = new URL(start.headers.get("location"));
    assert.equal(redirect.origin, "https://accounts.google.com");
    assert.equal(redirect.searchParams.get("scope"), scope);
    state.challenge = redirect.searchParams.get("code_challenge");
    const cookie = start.headers.get("set-cookie").split(";")[0];
    const callback =
      endpoint +
      "/oauth/callback?code=synthetic&state=" +
      redirect.searchParams.get("state");
    return (valid = true) =>
      handle(
        new Request(callback, { headers: { cookie: valid ? cookie : "" } }),
      );
  };
  return {
    ...db,
    root,
    cloud,
    opts,
    config,
    files,
    state,
    call,
    handle,
    launch,
  };
}

test("OAuth is bound to the primary user, cookie, state, PKCE and the first approved Drive identity", async (t) => {
  const { A, B, root, room, state, cloud, call, launch } = await sandbox(t);
  assert.equal((await call(B, { action: "connect" })).status, 403);
  assert.equal((await (await launch())(false)).status, 403);
  const finish = await launch();
  assert.equal(
    (await finish()).headers.get("location"),
    origin + "/?drive=connected",
  );
  assert.equal((await finish()).status, 403);
  assert.deepEqual(await cloud.quota(room), {
    used: 12345,
    total: 5000000000000,
  });
  assert.equal(state.refreshed, 1);
  const partner = await (
    await call(B, { action: "settings", kind: "manage" })
  ).json();
  assert.deepEqual(Object.keys(partner).sort(), [
    "connected",
    "consented",
    "mock",
  ]);
  assert.equal((await call(B, { action: "disconnect" })).status, 403);
  await call(A, { action: "disconnect" });
  await assert.rejects(cloud.quota(room));
  state.owner = "other-drive";
  assert.equal(
    (await (await launch())()).headers.get("location"),
    origin + "/?drive=failed",
  );
  assert.equal(
    (await (await call(B, { action: "settings" })).json()).connected,
    false,
  );
  for (const name of await readdir(join(root, "registry"))) {
    const raw = await readFile(join(root, "registry", name));
    assert.doesNotMatch(raw.toString(), /test-refresh|owner-first|other-drive/);
  }
});

test("encrypted upload checkpoint survives restart, validates parent, owner, hash and prevents duplicate publication", async (t) => {
  const { launch, cloud, root, room, opts, files, state } = await sandbox(t);
  await (
    await launch()
  )();
  const local = join(root, "sample");
  const bytes = Buffer.alloc(8 * 1024 * 1024 + 10, 5);
  await writeFile(local, bytes);
  const id = randomUUID();
  const input = [
    room,
    id,
    local,
    "image/jpeg",
    ["Photos", "2026", "12"],
    id + ".jpg",
  ];
  state.fail = true;
  await assert.rejects(cloud.store(...input), /interrupted/);
  const restored = googleDrive(opts);
  const proof = await restored.store(...input);
  assert.equal(state.offset, 8 * 1024 * 1024);
  assert.equal(proof.hash, hash(bytes));
  assert.deepEqual(await restored.store(...input), proof);
  assert.equal(state.uploaded, 1);
  const item = files.get(proof.driveId);
  const verify = () =>
    restored.verified(room, id, proof.hash, bytes.length, proof.driveId);
  for (const patch of [
    { parents: ["elsewhere"] },
    { shared: true },
    { trashed: true },
    { sha256Checksum: "bad" },
    { owners: [{ permissionId: "foreign" }] },
  ]) {
    files.set(item.id, { ...item, ...patch });
    await assert.rejects(verify());
  }
  files.set(item.id, { ...item, sha256Checksum: undefined });
  await verify();
  await assert.rejects(
    restored.verified(room, randomUUID(), proof.hash, bytes.length),
  );
  for (const name of await readdir(join(root, "registry"))) {
    const raw = await readFile(join(root, "registry", name));
    assert.doesNotMatch(
      raw.toString(),
      /test-refresh|private-session|owner-first/,
    );
  }
});

test("partner uploads through private gateway, poster and original are verified, ranges stream without provider data", async (t) => {
  const { launch, call, handle, config, attach, rpc, files, A, B } =
    await sandbox(t);
  await (
    await launch()
  )();
  const bytes = Buffer.from([255, 216, 255, 0, 1, 2, 3, 4, 5, 6]);
  const request = { id: randomUUID(), size: bytes.length, mime: "image/jpeg" };
  assert.equal((await call(B, { ...request, action: "start" })).status, 403);
  await call(B, { action: "consent" });
  const signed = await (await call(B, { ...request, action: "start" })).json();
  assert.ok(signed.url);
  const result = await handle(
    new Request(signed.url, {
      method: "PUT",
      headers: { ...signed.headers, "content-length": String(bytes.length) },
      body: bytes,
    }),
  );
  assert.equal(result.status, 200);
  const receipt = await (
    await call(B, { ...request, action: "finish" })
  ).json();
  assert.equal(receipt.id, signed.id);
  const s = await rpc("inspect", { owner: B, id: signed.id });
  assert.equal(s.provider, "google-drive");
  await attach(s);
  const worker = await driveWorker({
    ...config,
    encode: async (_, out) => {
      await writeFile(out, bytes);
      return { bytes: bytes.length };
    },
  });
  assert.deepEqual(await worker.runOnce(), { job: "poster", status: "done" });
  assert.deepEqual(await worker.runOnce(), { job: "stage", status: "done" });
  const grant = async (kind) =>
    (await call(A, { action: "read", kind, id: s.id })).json();
  const poster = await grant("poster"),
    original = await grant("original");
  for (const key of files.keys())
    assert.ok(!JSON.stringify([receipt, poster, original]).includes(key));
  assert.equal((await handle(new Request(poster.url))).status, 200);
  const res = await handle(
    new Request(original.url, { headers: { Range: "bytes=1-4" } }),
  );
  assert.equal(res.status, 206);
  assert.match(res.headers.get("cache-control"), /no-store/);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), bytes.subarray(1, 5));
  assert.equal(
    (await call(B, { action: "delete", confirmed: true, id: s.id })).status,
    200,
  );
  assert.equal((await handle(new Request(original.url))).status, 403);
  for (let i = 0; i < 2; i++)
    assert.equal((await worker.runOnce()).status, "done");
  assert.equal([...files.values()].filter((x) => x.trashed).length, 2);
});
