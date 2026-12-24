// This module runs only on the private, single-pair media host. The web app
// never receives Google credentials, resumable URLs, or the private catalogue.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import {
  readFile,
  writeFile,
  mkdir,
  rename,
  open,
  unlink,
} from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createWriteStream } from "node:fs";
import { hashFile, info, removeFile } from "./mockMedia.ts";
import { MediaError, requireMedia } from "./mediaGuard.ts";
import { httpsOrigin } from "./driveLocal.ts";

export const scope = "https://www.googleapis.com/auth/drive.file";
const api = "https://www.googleapis.com/drive/v3/";
const oauth = "https://oauth2.googleapis.com/";
const upload = "https://www.googleapis.com/upload/drive/v3/files";
const folderMime = "application/vnd.google-apps.folder";
const fields =
  "id,mimeType,trashed,parents,ownedByMe,shared,owners(permissionId),appProperties,size,sha256Checksum";
const nonce = () => randomBytes(32).toString("base64url");
const digest = (id: string) => createHash("sha256").update(id).digest("hex");
const validId = (id: unknown): id is string =>
  typeof id === "string" && /^[\w-]{4,256}$/.test(id);
type Binding = {
  owner: string;
  room: string;
  google: string;
  refresh?: string;
};
type RecordFile = {
  id: string;
  mime: string;
  parent?: string;
  owner: string;
  key: string;
  hash?: string;
  size?: number;
  session?: string;
  verified?: boolean;
};
type Options = {
  root: string;
  endpoint: string;
  origin: string;
  client: string;
  secret: string;
  encryption: string;
  send?: typeof fetch;
};
export function googleConfig(
  cfg: Pick<Options, "root" | "endpoint" | "origin">,
) {
  requireMedia(process.env.SAITNAL_DRIVE_POLICY_CONFIRMED === "1", 503);
  return googleDrive({
    ...cfg,
    client: process.env.GOOGLE_DRIVE_CLIENT_ID || "",
    secret: process.env.GOOGLE_DRIVE_CLIENT_SECRET || "",
    encryption: process.env.SAITNAL_DRIVE_ENCRYPTION_KEY || "",
  });
}

export function googleDrive(options: Options) {
  const { root, client, secret, encryption, send = fetch } = options;
  const callback = httpsOrigin(options.endpoint) + "/oauth/callback";
  const origin = httpsOrigin(options.origin);
  requireMedia(client && secret && /^[a-f0-9]{64}$/i.test(encryption), 503);
  const key = Buffer.from(encryption, "hex");
  const dir = join(root, "registry");
  const file = (label: string) => join(dir, digest(label));
  async function load<T>(label: string): Promise<T | undefined> {
    let data;
    try {
      data = await readFile(file(label));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    const dec = createDecipheriv("aes-256-gcm", key, data.subarray(0, 12));
    dec.setAAD(Buffer.from(label));
    dec.setAuthTag(data.subarray(12, 28));
    return JSON.parse(
      Buffer.concat([dec.update(data.subarray(28)), dec.final()]).toString(
        "utf8",
      ),
    );
  }
  async function save(label: string, value: unknown) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const iv = randomBytes(12);
    const enc = createCipheriv("aes-256-gcm", key, iv);
    enc.setAAD(Buffer.from(label));
    const data = Buffer.concat([
      enc.update(JSON.stringify(value), "utf8"),
      enc.final(),
    ]);
    const temp = file(label) + "." + nonce();
    await writeFile(temp, Buffer.concat([iv, enc.getAuthTag(), data]), {
      flag: "wx",
      mode: 0o600,
      flush: true,
    });
    await rename(temp, file(label));
  }
  async function credentials(room: string) {
    const record = await load<Binding>("account");
    requireMedia(record?.room === room && record.refresh, 503);
    return record;
  }
  async function request(url: string, init: RequestInit = {}) {
    const res = await send(url, {
      ...init,
      signal: init.signal ?? AbortSignal.timeout(120_000),
      cache: "no-store",
      redirect: "manual",
      referrerPolicy: "no-referrer",
    });
    if (res.status === 429) throw new MediaError(429);
    if (res.status === 403) {
      const reason = (await res.json().catch(() => null))?.error?.errors?.[0]
        ?.reason;
      throw new MediaError(
        reason === "storageQuotaExceeded"
          ? 507
          : /rateLimitExceeded/i.test(reason || "")
            ? 429
            : 403,
      );
    }
    return res;
  }
  async function tokens(params: Record<string, string>) {
    const res = await request(oauth + "token", {
      method: "POST",
      body: new URLSearchParams({
        client_id: client,
        client_secret: secret,
        ...params,
      }),
    });
    const value = await res.json();
    requireMedia(
      res.ok && value.access_token && (!value.scope || value.scope === scope),
      503,
    );
    return value;
  }
  const headers = (token: string) => ({ Authorization: "Bearer " + token });
  async function about(token: string) {
    const result = await request(
      api + "about?fields=user(permissionId),storageQuota(limit,usage)",
      { headers: headers(token) },
    );
    requireMedia(result.ok, 503);
    const data = await result.json();
    requireMedia(validId(data.user?.permissionId), 503);
    return data;
  }
  let cached: { stamp: string; token: string; until: number } | undefined;
  async function access(room: string) {
    const account = await credentials(room);
    const stamp = digest(account.refresh!);
    if (!cached || cached.stamp !== stamp || cached.until < Date.now()) {
      const data = await tokens({
        grant_type: "refresh_token",
        refresh_token: account.refresh!,
      });
      requireMedia(
        (await about(data.access_token)).user.permissionId === account.google,
        403,
      );
      cached = {
        stamp,
        token: data.access_token,
        until:
          Date.now() +
          Math.min(3000, Math.max(0, Number(data.expires_in || 0) - 90)) * 1000,
      };
    }
    return { token: cached.token, google: account.google };
  }
  async function quota(room: string) {
    const { token, google } = await access(room);
    const data = await about(token);
    requireMedia(data.user.permissionId === google, 403);
    const q = data.storageQuota;
    return {
      used: q?.usage == null ? null : Number(q.usage),
      total: q?.limit ? Number(q.limit) : null,
    };
  }
  // Both the one-time URL and the host-only browser cookie must match.
  type Pending = {
    bearer: string;
    owner: string;
    room: string;
    verifier: string;
    cookie?: string;
    until: number;
  };
  const pending = new Map<string, Pending>();
  function start(owner: string, room: string, bearer: string) {
    for (const [k, v] of pending) if (v.until <= Date.now()) pending.delete(k);
    requireMedia(pending.size < 16, 429);
    const id = nonce();
    pending.set(id, {
      bearer,
      owner,
      room,
      verifier: nonce(),
      until: Date.now() + 600000,
    });
    return { url: options.endpoint + "/oauth/start/" + id };
  }
  const cookie = "__Host-saitnal-drive=";
  function redirect(url: string, identity = "") {
    return new Response(null, {
      status: 303,
      headers: {
        Location: url,
        "Set-Cookie":
          cookie +
          identity +
          "; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=" +
          (identity ? 600 : 0),
        "Referrer-Policy": "no-referrer",
        "Cache-Control": "private, no-store",
      },
    });
  }
  async function authorize(
    req: Request,
    auth: (
      bearer: string,
    ) => Promise<{ owner: string; room: string; slot: number }>,
    connect: (owner: string) => Promise<unknown>,
  ) {
    const url = new URL(req.url);
    requireMedia(req.method === "GET", 405);
    const launch = url.pathname.startsWith("/oauth/start/");
    const id = launch
      ? url.pathname.slice(13)
      : url.searchParams.get("state") || "";
    const p = pending.get(id);
    requireMedia(p && p.until > Date.now(), 403);
    pending.delete(id);
    if (launch) {
      requireMedia(!p.cookie, 403);
      const state = nonce();
      p.cookie = nonce();
      pending.set(state, p);
      return redirect(
        "https://accounts.google.com/o/oauth2/v2/auth?" +
          new URLSearchParams({
            client_id: client,
            redirect_uri: callback,
            response_type: "code",
            scope,
            access_type: "offline",
            prompt: "select_account consent",
            state,
            code_challenge_method: "S256",
            code_challenge: createHash("sha256")
              .update(p.verifier)
              .digest("base64url"),
          }),
        p.cookie,
      );
    }
    const actual = req.headers
      .get("cookie")
      ?.split(/;\s*/)
      .find((v) => v.startsWith(cookie))
      ?.slice(cookie.length);
    requireMedia(
      p.cookie &&
        actual &&
        timingSafeEqual(
          Buffer.from(digest(actual)),
          Buffer.from(digest(p.cookie)),
        ),
      403,
    );
    const code = url.searchParams.get("code");
    if (!code) return redirect(origin + "/?drive=cancelled");
    try {
      const user = await auth(p.bearer);
      requireMedia(
        user.slot === 1 && user.owner === p.owner && user.room === p.room,
        403,
      );
      const data = await tokens({
        grant_type: "authorization_code",
        code,
        redirect_uri: callback,
        code_verifier: p.verifier,
      });
      requireMedia(data.refresh_token && data.scope === scope, 403);
      const google = (await about(data.access_token)).user.permissionId;
      const old = await load<Binding>("account");
      requireMedia(
        !old ||
          (old.owner === p.owner &&
            old.room === p.room &&
            old.google === google),
        403,
      );
      const binding = {
        owner: p.owner,
        room: p.room,
        google,
        refresh: data.refresh_token,
      };
      await save("account", binding);
      cached = undefined;
      await connect(p.owner);
      return redirect(origin + "/?drive=connected");
    } catch {
      return redirect(origin + "/?drive=failed");
    }
  }
  async function disconnect(room: string, owner: string) {
    const old = await load<Binding>("account");
    pending.clear();
    if (!old?.refresh) return;
    requireMedia(old.room === room && old.owner === owner, 403);
    cached = undefined;
    const res = await request(oauth + "revoke", {
      method: "POST",
      body: new URLSearchParams({ token: old.refresh }),
    });
    requireMedia(
      res.ok ||
        (res.status === 400 && (await res.json()).error === "invalid_token"),
      503,
    );
    await save("account", { ...old, refresh: undefined });
  }

  async function reserve(
    room: string,
    label: string,
    mime: string,
    parent?: string,
    size?: number,
    hash?: string,
  ) {
    const { token, google } = await access(room);
    const key = digest(room + "/" + label);
    const old = await load<RecordFile>(key);
    if (old) {
      requireMedia(
        old.owner === google &&
          old.mime === mime &&
          old.key === key &&
          old.parent === parent &&
          old.size === size &&
          old.hash === hash,
        409,
      );
      return old;
    }
    const res = await request(api + "files/generateIds?count=1&space=drive", {
      headers: headers(token),
    });
    requireMedia(res.ok, 503);
    const id = (await res.json()).ids?.[0];
    requireMedia(validId(id), 503);
    const record = {
      id,
      mime,
      parent,
      owner: google,
      key,
      size,
      hash,
    } as RecordFile;
    await save(key, record);
    return record;
  }
  const metadata = (r: RecordFile, name: string) =>
    JSON.stringify({
      id: r.id,
      name,
      mimeType: r.mime,
      parents: r.parent ? [r.parent] : undefined,
      appProperties: { saitnal: r.key },
    });
  const endpoint = (r: RecordFile) => api + "files/" + encodeURIComponent(r.id);
  async function check(
    room: string,
    r: RecordFile,
    allowMissing = false,
    allowTrash = false,
  ) {
    const { token, google } = await access(room);
    requireMedia(r.owner === google && validId(r.id), 403);
    const res = await request(endpoint(r) + "?fields=" + fields, {
      headers: headers(token),
    });
    if (res.status === 404 && allowMissing && !r.verified) return null;
    requireMedia(res.ok, 409);
    const m = await res.json();
    requireMedia(
      m.id === r.id &&
        m.ownedByMe === true &&
        m.shared === false &&
        m.owners?.[0]?.permissionId === google &&
        m.appProperties?.saitnal === r.key &&
        (allowTrash || m.trashed === false) &&
        m.mimeType === r.mime &&
        (!r.parent || (m.parents?.length === 1 && m.parents[0] === r.parent)),
      409,
    );
    if (r.hash && !m.trashed) {
      requireMedia(Number(m.size) === r.size, 409);
      let actual = m.sha256Checksum;
      if (!actual) {
        const back = await request(endpoint(r) + "?alt=media", {
          headers: headers(token),
        });
        requireMedia(back.ok && back.body, 502);
        const sum = createHash("sha256");
        for await (const part of Readable.fromWeb(
          back.body as import("node:stream/web").ReadableStream,
        ))
          sum.update(part);
        actual = sum.digest("hex");
      }
      requireMedia(actual === r.hash, 409);
    }
    return m;
  }
  // Folder creation is serialised across the gateway and worker. A lost
  // response is recovered by querying the preallocated ID, never by name.
  async function folder(room: string, path: string[]) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const lock = join(dir, "folders.lock");
    let handle;
    for (let i = 0; i < 120; i++) {
      try {
        handle = await open(lock, "wx", 0o600);
        break;
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
        await pause(250);
      }
    }
    requireMedia(handle, 503);
    try {
      let parent: string | undefined;
      let label = "folders";
      for (const name of ["사잇날", ...path]) {
        label += "/" + name;
        const r: RecordFile = await reserve(room, label, folderMime, parent);
        if (!(await check(room, r, true))) {
          const { token } = await access(room);
          const res = await request(api + "files", {
            method: "POST",
            headers: { ...headers(token), "Content-Type": "application/json" },
            body: metadata(r, name),
          });
          requireMedia(res.ok || res.status === 409, 502);
          await check(room, r);
        }
        if (!r.verified) await save(r.key, { ...r, verified: true });
        parent = r.id;
      }
      return parent!;
    } finally {
      await handle.close();
      await unlink(lock);
    }
  }
  async function store(
    room: string,
    label: string,
    source: string,
    mime: string,
    path: string[],
    name: string,
  ) {
    const size = (await info(source))?.size;
    requireMedia(size && size <= 1073741824, 413);
    const hash = await hashFile(source);
    const prior = await load<RecordFile>(digest(room + "/" + label));
    const parent = prior?.parent || (await folder(room, path));
    const r = await reserve(room, label, mime, parent, size, hash);
    const commit = async () => {
      await check(room, r);
      r.verified = true;
      delete r.session;
      await save(r.key, r);
      return { driveId: r.id, hash, bytes: size };
    };
    if (await check(room, r, true)) return commit();
    const { token } = await access(room);
    let offset = 0;
    const next = (res: Response) => {
      const range = res.headers.get("range");
      if (!range) return 0;
      const m = /^bytes=0-(\d+)$/i.exec(range);
      requireMedia(m, 502);
      return Number(m[1]) + 1;
    };
    const sessionURL = (value: string) => {
      const u = new URL(value);
      requireMedia(
        u.origin === "https://www.googleapis.com" &&
          u.pathname === "/upload/drive/v3/files" &&
          !u.username &&
          !u.password &&
          u.searchParams.has("upload_id"),
        502,
      );
      return value;
    };
    if (r.session) {
      const status = await request(sessionURL(r.session), {
        method: "PUT",
        headers: {
          ...headers(token),
          "Content-Length": "0",
          "Content-Range": "bytes */" + size,
        },
      });
      if (status.ok) return commit();
      if (status.status === 404 || status.status === 410) delete r.session;
      else {
        requireMedia(status.status === 308, 502);
        offset = next(status);
      }
    }
    if (!r.session) {
      const res = await request(upload + "?uploadType=resumable", {
        method: "POST",
        headers: {
          ...headers(token),
          "Content-Type": "application/json; charset=UTF-8",
          "X-Upload-Content-Type": mime,
          "X-Upload-Content-Length": String(size),
        },
        body: metadata(r, name),
      });
      if (res.status === 409) return commit();
      const url = res.headers.get("location");
      requireMedia(res.ok && url, 502);
      r.session = sessionURL(url);
      await save(r.key, r);
    }
    const handle = await open(source, "r");
    try {
      while (offset < size) {
        const part = Buffer.alloc(Math.min(8 * 1024 * 1024, size - offset));
        const { bytesRead } = await handle.read(part, 0, part.length, offset);
        requireMedia(bytesRead === part.length, 409);
        const res = await request(r.session, {
          method: "PUT",
          headers: {
            ...headers(token),
            "Content-Type": mime,
            "Content-Range":
              "bytes " + offset + "-" + (offset + bytesRead - 1) + "/" + size,
          },
          body: part,
        });
        if (res.ok) return await commit();
        requireMedia(res.status === 308, 502);
        const accepted = next(res);
        requireMedia(accepted > offset && accepted <= offset + bytesRead, 502);
        offset = accepted;
      }
      return await commit();
    } finally {
      await handle.close();
    }
  }
  async function verified(
    room: string,
    label: string,
    hash: string,
    bytes: number,
    id?: string,
  ) {
    const r = await load<RecordFile>(digest(room + "/" + label));
    requireMedia(
      r?.verified &&
        r.hash === hash &&
        r.size === bytes &&
        (!id || r.id === id),
      409,
    );
    await check(room, r);
    return r;
  }
  async function read(
    room: string,
    r: RecordFile,
    range?: string,
    signal?: AbortSignal,
  ) {
    const { token, google } = await access(room);
    requireMedia(
      r.owner === google && r.verified && r.hash && validId(r.id),
      403,
    );
    const res = await request(endpoint(r) + "?alt=media", {
      headers: { ...headers(token), ...(range ? { Range: range } : {}) },
      signal,
    });
    requireMedia(res.status === (range ? 206 : 200) && res.body, 502);
    if (range)
      requireMedia(
        res.headers.get("content-range") ===
          "bytes " + range.slice(6) + "/" + r.size,
        502,
      );
    return res.body;
  }
  async function download(room: string, r: RecordFile, target: string) {
    try {
      const body = await read(room, r);
      await pipeline(
        Readable.fromWeb(body as import("node:stream/web").ReadableStream),
        createWriteStream(target, { flags: "wx", mode: 0o600 }),
      );
      requireMedia(
        (await info(target))?.size === r.size &&
          (await hashFile(target)) === r.hash,
        409,
      );
    } catch (error) {
      await removeFile(target);
      throw error;
    }
  }
  async function trash(
    room: string,
    label: string,
    hash?: string | null,
    id?: string | null,
  ) {
    const r = await load<RecordFile>(digest(room + "/" + label));
    if (!r && !hash && !id) return;
    requireMedia(
      r?.hash && (!hash || r.hash === hash) && (!id || r.id === id),
      409,
    );
    const current = await check(room, r, true, true);
    if (!current || current.trashed) return;
    const { token } = await access(room);
    const res = await request(endpoint(r), {
      method: "PATCH",
      headers: { ...headers(token), "Content-Type": "application/json" },
      body: '{"trashed":true}',
    });
    requireMedia(
      res.ok && (await check(room, r, false, true))?.trashed === true,
      502,
    );
  }
  return {
    start,
    authorize,
    disconnect,
    quota,
    store,
    verified,
    read,
    download,
    trash,
  };
}
export type GoogleDrive = ReturnType<typeof googleDrive>;
