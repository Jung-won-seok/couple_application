import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { albumProvider, mediaLimit } from "../upload.ts";
import { MediaError, r2Store, requireMedia } from "./r2.ts";
import { budget } from "./budget.ts";
import { grant, relayConfig } from "./r2Grant.ts";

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

export async function membership(token: string) {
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
  return {
    client,
    owner: user.id,
    room,
    url,
    slot: member.data!.slot as 1 | 2,
  };
}

type Member = Awaited<ReturnType<typeof membership>>;
type Store = ReturnType<typeof r2Store>;
type Body = Record<string, unknown>;

// Never attach the user's Authorization header to the privileged client.
// Only the narrow verification, lease and cleanup procedures use this client.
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
    lease: (item: Body) =>
      rpc("r2_transfer_lease", { item: { ...item, owner: member.owner } }),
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
  // Only a resumability checksum leaves the server. It grants no access.
  return derive(["multipart", key, size, remoteId]).toString("base64url");
}

type Db = ReturnType<typeof verifier>;
type Lease = {
  remote: string | null;
  original: number | null;
  originalPlan: number | null;
  posterPlan: number | null;
  poster: number | null;
  save: (
    operation: "multipart" | "confirmed" | "planned",
    fields: Body,
  ) => Promise<void>;
};

// One control/PUT operation at a time for a media item, across server
// processes. A retry cannot create another set of multipart objects.
async function locked<T>(
  db: Db,
  id: string,
  run: (state: Lease) => Promise<T>,
) {
  const lease = randomUUID();
  const submit = (operation: string, fields: Body = {}) =>
    db.lease({ id, lease, operation, ...fields });
  const data = await submit("acquire");
  requireMedia(data, 409);
  try {
    return await run({
      ...data,
      save: async (operation, fields) => {
        requireMedia(await submit(operation, fields), 409);
      },
    });
  } finally {
    // Lost replies retain the lease for at most 15 min, never free bytes.
    await submit("release").catch(() => {});
  }
}

function checkTicket(
  key: string,
  size: number,
  raw: unknown,
  remote: string | null,
) {
  requireMedia(remote && typeof raw === "string", 403);
  const expected = Buffer.from(ticket(key, size, remote));
  const supplied = Buffer.from(raw);
  requireMedia(
    supplied.length === expected.length && timingSafeEqual(supplied, expected),
    403,
  );
  return remote;
}

function jobId(id: string, thumbnail: boolean) {
  return "legacy:" + id + (thumbnail ? ":poster" : ":original");
}

export async function registeredPath(
  member: Member,
  id: string,
  thumbnail: boolean,
) {
  requireMedia(isId(id), 403);
  const { data, error } = await member.client
    .from("media")
    .select("author_id,path,thumbnail_path")
    .eq("couple_id", member.room)
    .eq("id", id)
    .maybeSingle();
  requireMedia(!error && data && isId(data.author_id), 403);
  const base = [member.room, data.author_id, "r2", id].join("/");
  const path = thumbnail ? data.thumbnail_path : data.path;
  requireMedia(
    thumbnail
      ? path === base + ".thumb.jpg"
      : Array.from(extensions.values()).some(
          (ext) => path === base + "." + ext,
        ),
    403,
  );
  return path as string;
}

// The relay only accepts authenticated, server-generated intents. Never
// allow the browser to specify a key, upload owner or R2 upload ID.
export async function stagePart(
  member: Member,
  item: {
    id: string;
    mime: string;
    thumbnail: boolean;
    total: number;
    part?: number;
    remote?: string;
  },
  request: Request,
) {
  const { id, mime, thumbnail, total, part, remote } = item;
  const db = verifier(member);
  return locked(db, id, async (lease) => {
    const state = await db.state(id);
    requireMedia(state === "open" || (thumbnail && state === "active"), 403);
    requireMedia(!(thumbnail ? lease.poster : lease.original), 409);
    requireMedia(
      (thumbnail ? lease.posterPlan : lease.originalPlan) === total,
      409,
    );
    const size = part
      ? Math.min(partSize, total - (part - 1) * partSize)
      : total;
    requireMedia(
      request.body && request.headers.get("content-length") === String(size),
      413,
    );
    requireMedia(
      !request.headers.has("content-encoding") &&
        request.headers.get("content-type") === mime,
      415,
    );
    requireMedia(
      extensions.has(mime) && (!part || (remote && lease.remote === remote)),
      403,
    );
    const key =
      "pending/" +
      [member.room, member.owner, "r2", id].join("/") +
      "." +
      (thumbnail ? "thumb.jpg" : extensions.get(mime));
    const store = r2Store({ id: jobId(id, thumbnail), bytes: total * 2 });
    return store.streamPut(
      key,
      mime,
      size,
      request.body,
      request.signal,
      part && remote
        ? { uploadId: remote, partNumber: String(part) }
        : undefined,
    );
  });
}

async function cleanup(
  member: Member,
  store: Store,
  db: ReturnType<typeof verifier>,
  id: string,
  lease: Lease,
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
  if (lease.remote) {
    await store.remove("pending/" + data.path, lease.remote);
    await lease.save("multipart", { remote: null });
  }
  const paths = [data.path, base + ".thumb.jpg"];
  await Promise.all(
    paths.flatMap((key) => [store.remove(key), store.remove("pending/" + key)]),
  );
  requireMedia(
    !(
      await Promise.all(
        paths.flatMap((name) => [
          store.exists(name),
          store.exists("pending/" + name),
        ]),
      )
    ).some(Boolean),
    502,
  );
  for (const thumbnail of [false, true]) {
    await budget("remove", { id: jobId(id, thumbnail) });
  }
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
  const unbound = r2Store();
  const { action, mime, size, uploadId } = body;
  requireMedia(
    !["path", "author_id", "owner", "key", "driveId", "verified"].some(
      (k) => k in body,
    ),
    403,
  );
  if (action === "read") {
    requireMedia(isId(body.id), 403);
    const thumbnail = body.thumbnail === true;
    await registeredPath(member, body.id, thumbnail);
    await budget("check", { b: 1 });
    return grant({
      token,
      kind: "read",
      id: body.id,
      thumbnail,
      download: body.download === true,
    });
  }
  const local = body.id;
  requireMedia(isId(local));
  const db = verifier(member);
  if (action === "cleanup") {
    requireMedia((await db.state(local)) === "closed", 403);
    return locked(db, local, (lease) =>
      cleanup(member, unbound, db, local, lease),
    );
  }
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
  const id = legacy ? local : idFor(member, local, original);
  const suffix = thumbnail ? "thumb.jpg" : extensions.get(mime);
  const prefix = [member.room, member.owner, "r2", id].join("/") + ".";
  const path = prefix + suffix;
  const key = "pending/" + path;

  const initial = await db.state(id);
  requireMedia(initial !== "denied" && (!legacy || initial === "active"), 403);
  if (action !== "abandon") {
    requireMedia(
      action === "start" || action === "part" || action === "finish",
    );
    requireMedia(albumProvider() === "r2" || legacy, 503);
    requireMedia(
      typeof size === "number" && Number.isSafeInteger(size) && size > 0,
    );
    requireMedia(size <= mediaLimit(mime, "r2"), 413);
  }
  return locked(db, id, async (lease) => {
    if (action === "abandon") {
      requireMedia(!thumbnail);
      // Resolve the multipart identifier from the lease even if the user
      // lost the reply to start. A checksum cannot cancel a different session.
      if (uploadId && !lease.original && (await db.state(id)) === "open") {
        requireMedia(lease.originalPlan, 403);
        checkTicket(key, lease.originalPlan, uploadId, lease.remote);
      }
      // A committed row wins against an abandon request with a lost response.
      if ((await db.abandon(id, path)) !== true) {
        requireMedia((await db.state(id)) === "active", 409);
        return { ok: true };
      }
      return cleanup(member, unbound, db, id, lease);
    }

    requireMedia(typeof size === "number");
    const state = await db.state(id);
    requireMedia(
      state === "open" || state === "active",
      state === "closed" ? 409 : 403,
    );
    if (legacy) requireMedia(state === "active", 403);

    const receipt = { id, path };
    const done = { ...receipt, done: true, partSize: 0 };
    if (state === "active" && !thumbnail) {
      requireMedia(await unbound.exists(path), 409);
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
    const job = { id: jobId(id, thumbnail), bytes: 2 * size };
    const confirmed = thumbnail ? lease.poster : lease.original;
    const category = thumbnail ? ("poster" as const) : ("other" as const);
    const settle = () =>
      budget("commit", { id: job.id, bytes: size, category });
    if (confirmed) {
      requireMedia(confirmed === size && action !== "part", 409);
      await settle();
      requireMedia(await unbound.exists(path), 409);
      return action === "start" ? done : receipt;
    }
    const planned = thumbnail ? lease.posterPlan : lease.originalPlan;
    if (action === "part" && uploadId)
      checkTicket(key, size, uploadId, lease.remote);
    requireMedia(planned === size || (!planned && action === "start"), 409);
    const store = r2Store(job);
    if (action === "start") {
      relayConfig();
      if (legacy) {
        const s = await budget("status");
        if (s.a + s.reservedA >= 800000 || s.b + s.reservedB >= 8000000)
          throw new MediaError(507, "preview-paused");
      }
      // Maximum overlap is pending/ (parts or completed object) plus
      // destination. PutObject or multipart Create/parts/Complete plus copy.
      await budget("reserve", {
        ...job,
        category: "temporary",
        a: multipart ? count + 3 : 2,
        b: 8 + Number(multipart) + Number(thumbnail && state === "open"),
      });
      if (!planned) await lease.save("planned", { thumbnail, bytes: size });
      if (thumbnail && state === "open")
        requireMedia(
          await store.exists(prefix + extensions.get(original)),
          409,
        );
      if ((await store.exists(path)) || (await store.exists(key))) return done;
      if (!multipart) {
        await budget("assert", { ...job, checkB: 1 });
        return {
          ...receipt,
          done: false,
          partSize: 0,
          ...grant({ kind: "stage", token, id, mime, total: size, thumbnail }),
        };
      }
      if (uploadId) checkTicket(key, size, uploadId, lease.remote);
      const previous = lease.remote;
      const prior = previous ? await store.list(key, previous) : null;
      const remoteId =
        previous && prior ? previous : await store.create(key, mime);
      if (remoteId !== previous)
        await lease.save("multipart", { remote: remoteId });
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
      const remote = checkTicket(key, size, uploadId, lease.remote);
      await budget("assert", { ...job, checkB: 1 });
      return grant({
        kind: "stage",
        token,
        id,
        mime,
        total: size,
        thumbnail,
        part: n,
        remote,
      });
    }

    if (uploadId || body.parts) {
      requireMedia(
        multipart && Array.isArray(body.parts) && body.parts.length === count,
      );
      const etags = body.parts.map((p, index) => {
        requireMedia(p?.part === index + 1 && validEtag(p.etag));
        return p.etag;
      });
      const remote = checkTicket(key, size, uploadId, lease.remote);
      if (!(await store.exists(path))) await store.complete(key, remote, etags);
    }
    try {
      await store.publish(path, size, mime);
      requireMedia((await db.verify(id, path, mime, size)) === true, 409);
    } catch (error) {
      if ((await db.state(id)) === "closed") await store.remove(path);
      throw error;
    }
    await store.remove(key);
    requireMedia(!(await store.exists(key)), 502);
    await lease.save("confirmed", { thumbnail, bytes: size });
    await settle();
    return receipt;
  });
}
