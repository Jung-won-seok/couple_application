import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { albumProvider, mediaLimit } from "../upload.ts";
import { MediaError, r2Store, requireMedia } from "./r2.ts";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const extensions = new Map(
  Object.entries({
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/gif": "gif",
    "image/heic": "heic",
    "image/heif": "heif",
    "image/avif": "avif",
    "video/quicktime": "mov",
    "video/mp4": "mp4",
    "video/x-m4v": "m4v",
    "video/webm": "webm",
  }),
);
const partSize = 8 * 1024 * 1024;
const isId = (s: unknown): s is string => typeof s === "string" && uuid.test(s);
const validEtag = (s: unknown): s is string =>
  typeof s === "string" && /^("[0-9a-f]{32}"|[0-9a-f]{32})$/i.test(s);
const options = {
  persistSession: false,
  autoRefreshToken: false,
  detectSessionInUrl: false,
};

async function membership(token: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  requireMedia(url && key, 503);
  const client = createClient(url, key, {
    auth: options,
    global: { headers: { Authorization: "Bearer " + token } },
  });
  const {
    data: { user },
    error,
  } = await client.auth.getUser(token);
  requireMedia(!error && user && isId(user.id), 401);
  const member = await client
    .from("members")
    .select("couple_id,slot")
    .eq("user_id", user.id)
    .maybeSingle();
  const room = member.data?.couple_id;
  requireMedia(
    !member.error && isId(room) && [1, 2].includes(member.data?.slot),
    403,
  );
  return { client, owner: user.id, room, url };
}

type Member = Awaited<ReturnType<typeof membership>>;
type Store = ReturnType<typeof r2Store>;
type Body = Record<string, unknown>;

// Never attach the user's Authorization header to the privileged client.
// Only the four narrow verification and cleanup procedures use this client.
function verifier(member: Member) {
  const service = process.env.SUPABASE_SERVICE_ROLE_KEY;
  requireMedia(service, 503);
  const server = createClient(member.url, service, { auth: options });
  async function rpc(name: string, params: Body) {
    const { data, error, status } = await server.rpc(name, params);
    if (error) throw new MediaError(!status || status >= 500 ? 502 : 409);
    return data;
  }
  const args = (id: string) => ({ media_id: id, owner_id: member.owner });
  return {
    state: (id: string) => rpc("r2_upload_state", args(id)),
    abandon: (id: string, path: string) =>
      rpc("r2_abandon_upload", { ...args(id), original_path: path }),
    ack: (id: string, path: string) =>
      rpc("ack_r2_cleanup", { ...args(id), original_path: path }),
    verify: (id: string, path: string, mime: string, size: number) =>
      rpc("verify_r2_upload", {
        item: {
          id,
          couple_id: member.room,
          author_id: member.owner,
          path,
          mime,
          file_size: size,
        },
      }),
  };
}

// Domain separation from PIN credentials. Browser UUIDs are only idempotency
// keys, never storage keys. Re-issuing a lost response returns the same ID.
function derive(values: (string | number)[]) {
  const secret = process.env.SAITNAL_LOGIN_SECRET;
  requireMedia(secret && /^[0-9a-f]{64}$/i.test(secret), 503);
  return createHmac("sha256", Buffer.from(secret, "hex"))
    .update("saitnal:r2:v1:" + JSON.stringify(values))
    .digest();
}
function idFor(member: Member, local: string, mime: string) {
  const bytes = derive(["media", member.room, member.owner, local, mime]);
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = bytes.subarray(0, 16).toString("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}
function ticket(key: string, size: number, remoteId: string) {
  const encoded = Buffer.from(remoteId).toString("base64url");
  const mac = derive(["multipart", key, size, encoded]).toString("base64url");
  return [size, encoded, mac].join(".");
}
function openTicket(key: string, raw: unknown, size?: number) {
  requireMedia(typeof raw === "string" && raw.length < 4096);
  const fields = raw.split(".");
  requireMedia(fields.length === 3, 403);
  const [length, encoded, mac] = fields;
  const expected = derive(["multipart", key, Number(length), encoded]);
  const supplied = Buffer.from(mac || "", "base64url");
  requireMedia(
    encoded &&
      (!size || size === Number(length)) &&
      supplied.length === expected.length &&
      timingSafeEqual(supplied, expected),
    403,
  );
  return Buffer.from(encoded, "base64url").toString("utf8");
}

async function read(member: Member, store: Store, body: Body) {
  requireMedia(typeof body.path === "string" && body.path.length < 256);
  const [room, owner, provider, name, extra] = body.path.split("/");
  const id = name?.split(".")[0];
  requireMedia(
    room === member.room &&
      isId(owner) &&
      provider === "r2" &&
      isId(id) &&
      !extra,
    403,
  );
  const { data, error } = await member.client
    .from("media")
    .select("author_id,path,thumbnail_path")
    .eq("couple_id", room)
    .eq("id", id)
    .maybeSingle();
  requireMedia(
    !error &&
      data &&
      data.author_id === owner &&
      (data.path === body.path || data.thumbnail_path === body.path),
    403,
  );
  return store.direct(
    "GET",
    body.path,
    body.download === true
      ? {
          "response-content-disposition": 'attachment; filename="' + name + '"',
        }
      : {},
  );
}

async function cleanup(
  member: Member,
  store: Store,
  db: ReturnType<typeof verifier>,
  id: string,
) {
  const { data, error } = await member.client
    .from("media_cleanup")
    .select("path,thumbnail_path")
    .eq("id", id)
    .eq("author_id", member.owner)
    .eq("couple_id", member.room)
    .maybeSingle();
  requireMedia(!error, 502);
  // A retry following a lost ACK is safe. The deleted ID remains tombstoned.
  requireMedia((await db.state(id)) === "closed", 403);
  if (!data) return { ok: true };
  const base = [member.room, member.owner, "r2", id].join("/");
  requireMedia(
    Array.from(extensions.values()).some(
      (ext) => data.path === base + "." + ext,
    ) &&
      (!data.thumbnail_path || data.thumbnail_path === base + ".thumb.jpg"),
    403,
  );
  const paths = [data.path, base + ".thumb.jpg"];
  await Promise.all(
    paths.flatMap((key) => [store.remove(key), store.remove("pending/" + key)]),
  );
  requireMedia(
    !(await Promise.all(paths.map(store.exists))).some(Boolean),
    502,
  );
  if ((await db.ack(id, data.path)) !== true) {
    // A second tab may have completed the same job. Only accept an actual ACK.
    const check = await member.client
      .from("media_cleanup")
      .select("id")
      .eq("id", id)
      .maybeSingle();
    requireMedia(!check.error && !check.data, 409);
  }
  return { ok: true };
}

export async function mediaRequest(token: string, body: Body) {
  const member = await membership(token);
  const store = r2Store();
  const { action, mime, size, uploadId } = body;
  if (action === "read") return read(member, store, body);
  requireMedia(isId(body.id));
  const db = verifier(member);
  if (action === "cleanup") return cleanup(member, store, db, body.id);
  const thumbnail = body.thumbnail === true;
  const legacy = body.legacy === true;
  requireMedia(!legacy || thumbnail);
  requireMedia(
    typeof mime === "string" &&
      extensions.has(mime) &&
      (!thumbnail || mime === "image/jpeg"),
    415,
  );
  const original = thumbnail && !legacy ? body.originalMime : mime;
  requireMedia(typeof original === "string" && extensions.has(original), 415);
  const id = legacy ? body.id : idFor(member, body.id, original);
  const suffix = thumbnail ? "thumb.jpg" : extensions.get(mime);
  const prefix = [member.room, member.owner, "r2", id].join("/") + ".";
  const path = prefix + suffix;
  const key = "pending/" + path;

  if (action === "abandon") {
    requireMedia(!thumbnail);
    if (uploadId) await store.remove(key, openTicket(key, uploadId));
    // A committed row wins against an abandon request with a lost response.
    if ((await db.abandon(id, path)) !== true) {
      requireMedia((await db.state(id)) === "active", 409);
      return { ok: true };
    }
    return cleanup(member, store, db, id);
  }

  requireMedia(action === "start" || action === "part" || action === "finish");
  requireMedia(albumProvider() === "r2" || legacy, 503);
  requireMedia(
    typeof size === "number" && Number.isSafeInteger(size) && size > 0,
  );
  requireMedia(size <= mediaLimit(mime, "r2"), 413);
  const state = await db.state(id);
  requireMedia(
    state === "open" || state === "active",
    state === "closed" ? 409 : 403,
  );
  if (legacy) requireMedia(state === "active", 403);
  if (thumbnail && state === "open") {
    requireMedia(await store.exists(prefix + extensions.get(original)), 409);
  }
  const receipt = { id, path };
  const done = { ...receipt, done: true, partSize: 0 };
  if (state === "active" && !thumbnail) {
    requireMedia(await store.exists(path), 409);
    // Re-fetch only the exact already committed row on retry.
    const existing = await member.client
      .from("media")
      .select("mime,file_size,path")
      .eq("id", id)
      .eq("author_id", member.owner)
      .maybeSingle();
    requireMedia(
      existing.data?.path === path &&
        existing.data.mime === mime &&
        existing.data.file_size === size &&
        action !== "part",
      409,
    );
    return done;
  }
  const count = Math.ceil(size / partSize);
  const multipart = size > 2 * partSize && !thumbnail;
  const partLength = (n: number) =>
    Math.min(partSize, size - (n - 1) * partSize);
  const headers = { "content-type": mime };
  if (action === "start") {
    if ((await store.exists(path)) || (await store.exists(key))) return done;
    if (!multipart)
      return {
        ...receipt,
        done: false,
        partSize: 0,
        ...store.direct(
          "PUT",
          key,
          {},
          { ...headers, "if-none-match": "*" },
          size,
        ),
      };
    const previous = uploadId ? openTicket(key, uploadId, size) : undefined;
    const prior = previous ? await store.list(key, previous) : null;
    const remoteId =
      previous && prior ? previous : await store.create(key, mime);
    const parts = (prior ?? []).filter(
      (p) =>
        p.part >= 1 &&
        p.part <= count &&
        p.size === partLength(p.part) &&
        validEtag(p.etag),
    );
    return {
      ...receipt,
      done: false,
      partSize,
      uploadId: ticket(key, size, remoteId),
      parts,
    };
  }
  if (action === "part") {
    const n = body.part;
    requireMedia(
      multipart &&
        typeof n === "number" &&
        Number.isInteger(n) &&
        n >= 1 &&
        n <= count,
    );
    return store.direct(
      "PUT",
      key,
      {
        uploadId: openTicket(key, uploadId, size),
        partNumber: String(n),
      },
      headers,
      partLength(n),
    );
  }
  if (uploadId || body.parts) {
    requireMedia(
      multipart && Array.isArray(body.parts) && body.parts.length === count,
    );
    const etags = body.parts.map((p, index) => {
      requireMedia(p?.part === index + 1 && validEtag(p.etag));
      return p.etag;
    });
    const remote = openTicket(key, uploadId, size);
    if (!(await store.exists(path))) await store.complete(key, remote, etags);
  }
  try {
    await store.publish(path, size, mime);
    requireMedia((await db.verify(id, path, mime, size)) === true, 409);
  } catch (error) {
    // A cancellation can finish between the state check and CopyObject. Never
    // remove anything on an ambiguous timeout or when an active record won.
    if ((await db.state(id)) === "closed") await store.remove(path);
    throw error;
  }
  // Expiration of pending/ objects is a second safety net if this fails.
  await store.remove(key).catch(() => {});
  return receipt;
}
