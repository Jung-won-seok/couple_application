import type { GoogleDrive } from "./googleDrive.ts";
import { createHmac, randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { Readable } from "node:stream";
import { albumProvider, mediaLimit } from "../upload.ts";
import {
  assets,
  AssetError,
  type AssetRpc,
  type AssetState,
} from "./assets.ts";
import { boundedJSON, privateJSON } from "./driveLocal.ts";
import { membership } from "./media.ts";
import { probeSource } from "./transcode.ts";
import { MediaError, requireMedia } from "./mediaGuard.ts";
import { disk, countOf, chunk, info, partBytes, uuid } from "./mockMedia.ts";

type User = { owner: string; room: string; slot: number };
type Auth = (token: string) => Promise<User>;
type Mode = "original" | "playback" | "poster" | "put";
type Ticket = {
  user: User;
  bearer: string;
  id: string;
  mode: Mode;
  part?: number;
  download?: boolean;
  until: number;
};
type Config = {
  root: string;
  endpoint: string;
  origin: string;
  secret: string;
  auth?: Auth;
  rpc?: AssetRpc;
  cloud?: GoogleDrive;
  now?: () => number;
  uploads?: boolean;
  probe?: typeof probeSource;
};
type Body = Record<string, unknown>;
const video = (s: AssetState) => s.mime.startsWith("video/");
const mimeTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/heic",
  "image/heif",
  "image/avif",
  "video/mp4",
  "video/quicktime",
  "video/x-m4v",
  "video/webm",
];
function idFor(user: User, nonce: string, secret: string) {
  const b = createHmac("sha256", Buffer.from(secret, "hex"))
    .update("saitnal:drive:v1:" + user.room + ":" + user.owner + ":" + nonce)
    .digest();
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const s = b.toString("hex");
  return [
    s.slice(0, 8),
    s.slice(8, 12),
    s.slice(12, 16),
    s.slice(16, 20),
    s.slice(20, 32),
  ].join("-");
}
function state(s: AssetState) {
  return {
    status: s.status,
    connected: s.connected,
    places: s.places,
    cover: s.cover,
    poster: !!s.poster,
    playback: !!s.playback,
  };
}
export function rangeFor(value: string | null, size: number) {
  if (!value) return { start: 0, end: size - 1 };
  const m = /^bytes=(\d*)-(\d*)$/i.exec(value);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start >= size ||
    start > end
  )
    return null;
  return { start, end };
}

export async function driveGateway(config: Config) {
  const {
    origin,
    endpoint,
    secret,
    rpc,
    cloud,
    auth = membership,
    now = Date.now,
    probe = probeSource,
  } = config;
  requireMedia(/^[\da-f]{64}$/i.test(secret), 503);
  const files = disk(config.root);
  await files.init();
  const tickets = new Map<string, Ticket>();
  // File verification and a resumed cloud upload can outlive a web request.
  // Keep this work on the media host and let the client poll with its own
  // session. After a restart the persisted parts and session rebuild the job.
  type Completion = { result: unknown } | { error: unknown };
  const finishing = new Map<string, Promise<Completion>>();
  async function execute(user: User, bearer: string, body: Body) {
    if (!cloud || body.action !== "finish" || !uuid(body.id))
      return command(user, bearer, body);
    const key = [user.room, user.owner, body.id].join(":");
    let job = finishing.get(key);
    if (!job) {
      requireMedia(finishing.size < 16, 429);
      job = command(user, bearer, body).then(
        (result) => ({ result }),
        (error) => ({ error }),
      );
      finishing.set(key, job);
      void job.then(() => {
        setTimeout(() => {
          if (finishing.get(key) === job) finishing.delete(key);
        }, 60000).unref();
      });
    }
    let timer: NodeJS.Timeout | undefined;
    const progress = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), 2500);
    });
    const outcome = await Promise.race([job, progress]);
    clearTimeout(timer);
    if (!outcome) return { processing: true };
    finishing.delete(key);
    if ("error" in outcome) throw outcome.error;
    return outcome.result;
  }
  // Capabilities are process-local, scoped, short-lived and invalidated by
  // restart. No bearer, URL, user-supplied filename or object key in storage.
  function grant(t: Omit<Ticket, "until">) {
    for (const [key, value] of tickets)
      if (value.until <= now()) tickets.delete(key);
    requireMedia(tickets.size < 4096, 429);
    const key = randomBytes(32).toString("base64url");
    const expiresAt = now() + 5 * 60_000;
    tickets.set(key, { ...t, until: expiresAt });
    return { url: endpoint + "/stream/" + key, expiresAt };
  }
  async function command(user: User, bearer: string, body: Body) {
    const { owner, room } = user;
    const { action, mime, size, kind } = body;
    const uploads = config.uploads ?? albumProvider() === "drive";
    // Author, room, target, connection, receipts and all keys come from the
    // validated session or private DB. Do not pass arbitrary JSON into RPCs.
    requireMedia(
      Object.keys(body).every((k) =>
        [
          "action",
          "id",
          "mime",
          "size",
          "kind",
          "part",
          "parts",
          "uploadId",
          "thumbnail",
          "legacy",
          "download",
          "confirmed",
        ].includes(k),
      ),
    );
    if (
      action === "settings" ||
      action === "connect" ||
      action === "disconnect" ||
      action === "consent" ||
      action === "revoke"
    ) {
      if (action === "connect" || action === "disconnect") {
        requireMedia(user.slot === 1, 403);
        if (cloud && action === "connect")
          return cloud.start(owner, room, bearer);
        if (action === "disconnect") tickets.clear();
        if (cloud) {
          await files.exclusive(
            "00000000-0000-4000-8000-000000000000",
            async () => {
              await assets("disconnect", { owner }, rpc);
              await cloud.disconnect(room, owner);
            },
          );
        }
      }
      const result = await assets(
        action === "disconnect" && cloud ? "settings" : action,
        { owner },
        rpc,
      );
      const basic = {
        mock: !cloud,
        connected: result.connected,
        consented: result.consented,
      };
      if (user.slot !== 1 || body.kind !== "manage") return basic;
      const summary = await assets("summary", { owner }, rpc);
      const quota =
        cloud && result.connected
          ? await cloud.quota(room).catch(() => null)
          : null;
      return {
        ...basic,
        summary,
        quota,
        stale: result.stale,
        needsAuth: !!cloud && result.connected && !quota,
      };
    }
    requireMedia(uuid(body.id));
    const key = body.id;
    if (
      action === "read" ||
      action === "lookup" ||
      action === "played" ||
      action === "enqueue" ||
      action === "delete" ||
      action === "retry"
    ) {
      const args = { owner, id: key };
      if (action === "delete" || action === "retry") {
        requireMedia(body.confirmed === true, 409);
        await files.exclusive(key, () =>
          assets(action, { ...args, confirmed: true }, rpc),
        );
        return { ok: true };
      }
      const record = await assets(
        action === "played" ? "played" : "lookup",
        args,
        rpc,
      );
      if (!record.connected) return { ...state(record), status: "reconnect" };
      requireMedia(
        record.provider === (cloud ? "google-drive" : "mock-drive"),
        409,
      );
      if (action === "lookup" || action === "played") return state(record);
      if (
        action === "enqueue" ||
        (action === "read" &&
          kind === "playback" &&
          !record.playback &&
          record.status === "evicted")
      ) {
        if (record.playback || record.status === "preparing")
          return state(record);
        return state(await assets("enqueue", args, rpc));
      }
      requireMedia(
        kind === "original" || kind === "playback" || kind === "poster",
      );
      if (kind === "original") {
        try {
          if (!cloud) await files.original(record, true);
        } catch {
          return privateJSON({ error: "original" }, 409);
        }
      } else {
        if (kind === "playback") requireMedia(video(record));
        if (!record[kind]) return state(record);
        if (kind === "playback") await assets("lease", args, rpc);
      }
      return {
        ...state(record),
        ...grant({
          user,
          bearer,
          id: key,
          mode: kind,
          download: body.download === true,
        }),
      };
    }

    const id = idFor(user, key, secret);
    const args = { owner, id };
    if (action === "abandon") {
      await files.exclusive(id, async () => {
        if (await assets("known", args, rpc)) await assets("cancel", args, rpc);
      });
      return { ok: true };
    }
    requireMedia(
      action === "start" || action === "part" || action === "finish",
    );
    requireMedia(uploads, 503);
    requireMedia(
      !body.legacy &&
        !body.thumbnail &&
        typeof mime === "string" &&
        mimeTypes.includes(mime),
      415,
    );
    requireMedia(
      typeof size === "number" && Number.isSafeInteger(size) && size > 0,
    );
    requireMedia(size <= mediaLimit(mime, "drive"), 413);
    requireMedia(!body.uploadId || body.uploadId === id, 403);
    const count = countOf(size);
    const putGrant = (part: number) => ({
      ...grant({ user, bearer, id, part, mode: "put" }),
      headers: { "Content-Type": mime },
    });
    return files.exclusive(id, async () => {
      const settings = await assets("settings", { owner }, rpc);
      if (!settings.connected) return privateJSON({ error: "reconnect" }, 503);
      if (!settings.consented) return privateJSON({ error: "consent" }, 403);
      const s = await assets(
        action === "start" ? "begin" : "inspect",
        {
          ...args,
          mime,
          size,
          provider: cloud ? "google-drive" : "mock-drive",
        },
        rpc,
      );
      requireMedia(
        s.provider === (cloud ? "google-drive" : "mock-drive") &&
          s.owner === owner &&
          s.room === user.room &&
          s.size === size &&
          s.mime === mime &&
          s.status !== "deleted",
        409,
      );
      const receipt = { id, path: s.path, thumbnail_path: s.thumbnail };
      if (s.hash && s.driveId) {
        requireMedia(action !== "part", 409);
        if (!s.attached) {
          if (cloud)
            await cloud.verified(room, s.id, s.hash, s.size, s.driveId);
          else await files.original(s);
        }
        return { ...receipt, done: true, partSize: 0 };
      }
      if (action === "start") {
        if (s.status === "uploaded")
          return { ...receipt, done: true, partSize: 0 };
        if (count === 1)
          return { ...receipt, done: false, partSize: 0, ...putGrant(1) };
        return {
          ...receipt,
          done: false,
          uploadId: id,
          partSize: chunk,
          parts: await files.parts(s),
        };
      }
      if (action === "part") {
        const n = body.part;
        requireMedia(
          s.status === "uploading" &&
            count > 1 &&
            body.uploadId === id &&
            typeof n === "number" &&
            Number.isInteger(n) &&
            n > 0 &&
            n <= count,
        );
        return putGrant(n);
      }
      if (s.status !== "uploaded") {
        if (count > 1)
          requireMedia(
            body.uploadId === id &&
              Array.isArray(body.parts) &&
              body.parts.length === count,
            409,
          );
        // No stage is considered complete based on client receipts alone.
        const parts = await files.parts(s);
        requireMedia(parts.length === count, 409);
        if (count > 1) {
          const list = body.parts as Array<{ part: number; etag: string }>;
          requireMedia(
            parts.every(
              (p, i) => list[i]?.part === p.part && list[i]?.etag === p.etag,
            ),
            409,
          );
        }
        await assets("uploaded", args, rpc);
      }
      const assembled = await files.transfer(s);
      const path = await files.original({ ...s, ...assembled });
      // A matching extension and file signature alone are not a media stream.
      try {
        const metadata = await probe(path);
        requireMedia(
          metadata.width > 0 &&
            metadata.height > 0 &&
            (!video(s) || metadata.duration > 0),
          415,
        );
      } catch (e) {
        if (e instanceof Error && e.message === "ffprobe_missing")
          throw new MediaError(503);
        throw new MediaError(415);
      }
      const date = new Date().toISOString();
      const dirs = video(s)
        ? ["Videos", "Originals", date.slice(0, 4)]
        : ["Photos", date.slice(0, 4), date.slice(5, 7)];
      const proof = cloud
        ? await cloud.store(
            room,
            s.id,
            path,
            s.mime,
            dirs,
            s.path.split("/").at(-1)!,
          )
        : assembled;
      requireMedia(proof.hash === assembled.hash, 409);
      const verified = await assets("verify", { ...args, ...proof }, rpc);
      requireMedia(
        verified.hash === proof.hash &&
          verified.driveId === proof.driveId &&
          verified.size === size,
        409,
      );
      return { ...receipt, thumbnail_path: verified.thumbnail };
    });
  }

  async function stream(request: Request, key: string) {
    const t = tickets.get(key);
    requireMedia(t && t.until > now(), 403);
    const member = await auth(t.bearer);
    requireMedia(
      member.owner === t.user.owner && member.room === t.user.room,
      403,
    );
    const args = { owner: member.owner, id: t.id };
    if (t.mode === "put") {
      const body = request.body;
      const part = t.part;
      requireMedia(request.method === "PUT" && body && part, 405);
      return files.exclusive(t.id, async () => {
        const s = await assets("inspect", args, rpc);
        requireMedia(
          s.connected &&
            s.consented &&
            s.status === "uploading" &&
            !s.attached &&
            s.owner === member.owner,
          409,
        );
        requireMedia(request.headers.get("content-type") === s.mime, 415);
        requireMedia(
          Number(request.headers.get("content-length")) ===
            partBytes(s.size, part),
          413,
        );
        const etag = await files.put(
          s,
          part,
          Readable.fromWeb(body as import("node:stream/web").ReadableStream),
        );
        return new Response(null, { headers: { ETag: etag } });
      });
    }
    requireMedia(request.method === "GET" || request.method === "HEAD", 405);
    const s = await assets(
      t.mode === "playback" ? "lease" : "lookup",
      args,
      rpc,
    );
    requireMedia(
      s.connected && s.provider === (cloud ? "google-drive" : "mock-drive"),
      403,
    );
    let file = "",
      bytes: number,
      mime: string;
    let remote;

    if (t.mode === "original") {
      if (cloud) {
        requireMedia(s.hash && s.driveId, 409);
        remote = await cloud.verified(s.room, s.id, s.hash, s.size, s.driveId);
      } else file = await files.original(s, true);
      bytes = s.size;
      mime = s.mime;
    } else {
      const source = s[t.mode];
      requireMedia(source, 404);
      bytes = source.bytes;
      if (cloud)
        remote = await cloud.verified(s.room, source.key, source.hash, bytes);
      else {
        file = files.preview(source.key);
        requireMedia((await info(file))?.size === bytes, 404);
      }
      mime = t.mode === "poster" ? "image/jpeg" : "video/mp4";
    }
    const range = request.headers.get("range");
    const span = rangeFor(range, bytes);
    if (!span)
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": "bytes */" + bytes },
      });
    const { start, end } = span;
    const headers = new Headers({
      "Content-Type": mime,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
    });
    if (range)
      headers.set("Content-Range", "bytes " + start + "-" + end + "/" + bytes);
    if (t.download)
      headers.set(
        "Content-Disposition",
        'attachment; filename="saitnal.' +
          (t.mode === "original"
            ? s.path.split(".").at(-1)
            : t.mode === "poster"
              ? "jpg"
              : "mp4") +
          '"',
      );
    const body =
      request.method === "HEAD"
        ? null
        : cloud && remote
          ? await cloud.read(
              s.room,
              remote,
              range ? "bytes=" + start + "-" + end : undefined,
              request.signal,
            )
          : (Readable.toWeb(
              createReadStream(file, { start, end }),
            ) as ReadableStream<Uint8Array>);
    return new Response(body, { status: range ? 206 : 200, headers });
  }
  async function dispatch(request: Request) {
    try {
      const from = request.headers.get("origin");
      requireMedia(!from || from === origin, 403);
      const path = new URL(request.url).pathname;
      if (
        cloud &&
        (path === "/oauth/callback" || path.startsWith("/oauth/start/"))
      ) {
        return await files.exclusive(
          "00000000-0000-4000-8000-000000000000",
          () =>
            cloud.authorize(request, auth, (owner) =>
              assets("connect", { owner }, rpc),
            ),
        );
      }
      if (path === "/control") {
        requireMedia(request.method === "POST", 405);
        const token = request.headers
          .get("authorization")
          ?.match(/^Bearer (\S{1,8185})$/)?.[1];
        requireMedia(token, 401);
        const result = await execute(
          await auth(token),
          token,
          await boundedJSON(request),
        );
        return result instanceof Response ? result : privateJSON(result);
      }
      requireMedia(/^\/stream\/[\w-]{43}$/.test(path), 404);
      if (request.method === "OPTIONS")
        return new Response(null, { status: 204 });
      return await stream(request, path.slice(8));
    } catch (e) {
      const status =
        e instanceof MediaError || e instanceof AssetError
          ? e.status
          : e instanceof SyntaxError
            ? 400
            : 503;
      return privateJSON(
        { error: status === 507 || status === 429 ? "quota" : "unavailable" },
        status,
      );
    }
  }
  return async (request: Request) => {
    const res = await dispatch(request);
    const headers = res.headers;
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Access-Control-Allow-Methods", "PUT, GET, HEAD, OPTIONS");
    headers.set("Access-Control-Allow-Headers", "Content-Type, Range");
    headers.set(
      "Access-Control-Expose-Headers",
      "ETag, Content-Length, Content-Range, Accept-Ranges",
    );
    headers.set("Cache-Control", "private, no-store");
    headers.set("Referrer-Policy", "no-referrer");
    headers.set("Vary", "Origin, Authorization");
    return res;
  };
}
