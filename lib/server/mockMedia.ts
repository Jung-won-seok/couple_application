// Storage emulator. Paths below are derived only from service RPC receipts.
// The local multipart upload is a sequence of immutable files. Finalizing
// joins the stream, never allocates a second full-size object in local.
import { createHash, randomUUID } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, rename, rmdir, stat, unlink } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { matchesMedia, MediaError, requireMedia } from "./mediaGuard.ts";
import type { AssetState, AssetFile } from "./assets.ts";

export const chunk = 8 * 1024 * 1024;
export const countOf = (size: number) =>
  size > 2 * chunk ? Math.ceil(size / chunk) : 1;
export const partBytes = (size: number, part: number) =>
  countOf(size) === 1 ? size : Math.min(chunk, size - (part - 1) * chunk);
export const uuid = (s: unknown): s is string =>
  typeof s === "string" && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/.test(s);
const absent = (e: unknown) => (e as NodeJS.ErrnoException)?.code === "ENOENT";
export async function info(file: string) {
  try {
    return await stat(file);
  } catch (e) {
    if (!absent(e)) throw e;
    return null;
  }
}
export async function removeFile(file: string) {
  try {
    await unlink(file);
  } catch (e) {
    if (!absent(e)) throw e;
  }
  requireMedia(!(await info(file)), 502);
}
export async function hashFile(file: string) {
  const sum = createHash("sha256");
  for await (const buf of createReadStream(file)) sum.update(buf);
  return sum.digest("hex");
}
// This names the slot-1 owner's app folder in the emulator, independent of
// which member uploaded the photo. No directory listing endpoint exists.
export function identity(s: AssetState) {
  requireMedia(uuid(s.id) && uuid(s.room) && s.version === 1, 409);
  return createHash("sha256")
    .update("mock:slot1:" + s.room + ":album:" + s.id + ":" + s.version)
    .digest("hex");
}

export function disk(root: string) {
  const section = (name: string) => join(root, name);
  const staging = section("incoming");
  const vault = section("assembled");
  const trash = section("slot1-trash");
  const cache = section("thumbnails");
  const work = section("encoder");
  const lock = section("locks");
  async function init() {
    await Promise.all(
      [staging, vault, trash, cache, work, lock].map((dir) =>
        mkdir(dir, { recursive: true, mode: 0o700 }),
      ),
    );
  }
  // Cross-process exclusion between the gateway and the queue worker.
  // Never steal a stale lock automatically while the only copy is at risk.
  async function exclusive<T>(id: string, fn: () => Promise<T>) {
    requireMedia(uuid(id));
    const dir = join(lock, id);
    try {
      await mkdir(dir);
    } catch {
      throw new MediaError(409);
    }
    try {
      return await fn();
    } finally {
      await rmdir(dir);
    }
  }
  function partPath(id: string, n: number) {
    requireMedia(uuid(id) && Number.isInteger(n) && n > 0 && n <= 128);
    return join(staging, id + "." + n);
  }
  async function parts(s: AssetState) {
    const result = [];
    for (let i = 1; i <= countOf(s.size); i++) {
      const path = partPath(s.id, i);
      const meta = await info(path);
      if (!meta) continue;
      requireMedia(meta.size === partBytes(s.size, i), 409);
      result.push({ part: i, etag: '"' + (await hashFile(path)) + '"' });
    }
    return result;
  }
  async function put(s: AssetState, n: number, body: Readable) {
    const path = partPath(s.id, n),
      bytes = partBytes(s.size, n);
    const sum = createHash("sha256");
    const prior = await info(path);
    let length = 0;
    const temp = path + ".writing";
    // A leftover partial PUT is never a completed part. The same reservation
    // covers the retry, after detecting and removing the incomplete fragment.
    if (await info(temp)) await removeFile(temp);
    async function* bounded() {
      for await (const buf of body) {
        length += buf.length;
        requireMedia(length <= bytes, 413);
        sum.update(buf);
        yield buf;
      }
      requireMedia(length === bytes, 400);
    }
    if (prior) {
      for await (const _ of bounded()) {
        /* compare without writing a second object */
      }
      const hash = sum.digest("hex");
      requireMedia(
        prior.size === bytes && hash === (await hashFile(path)),
        409,
      );
      return '"' + hash + '"';
    }
    try {
      await pipeline(
        bounded(),
        createWriteStream(temp, { flags: "wx", mode: 0o600 }),
      );
      await rename(temp, path);
      return '"' + sum.digest("hex") + '"';
    } catch (e) {
      await removeFile(temp);
      throw e;
    }
  }
  async function dropStage(s: AssetState) {
    for (let i = 1; i <= countOf(s.size); i++) {
      const path = partPath(s.id, i);
      await removeFile(path);
      await removeFile(path + ".writing");
    }
  }
  async function transfer(
    s: AssetState,
    etags?: Array<{ part: number; etag: string }>,
  ) {
    requireMedia(s.connected && s.consented, 403);
    const driveId = identity(s);
    const final = join(vault, driveId);
    const temp = final + ".resuming";
    const complete = await info(final);
    const offset = complete?.size ?? (await info(temp))?.size ?? 0;
    requireMedia(offset <= s.size, 409);
    const handle = complete ? null : await open(temp, "a", 0o600);
    const sum = createHash("sha256");
    let sent = 0;
    try {
      const count = countOf(s.size);
      if (etags) requireMedia(etags.length === count, 409);
      for (let i = 1; i <= count; i++) {
        const path = partPath(s.id, i);
        const meta = await info(path);
        requireMedia(meta?.size === partBytes(s.size, i), 409);
        const partSum = createHash("sha256");
        for await (const buf of createReadStream(path)) {
          if (!sent)
            requireMedia(matchesMedia(buf.subarray(0, 128), s.mime), 415);
          partSum.update(buf);
          sum.update(buf);
          if (handle && sent + buf.length > offset)
            await handle.writeFile(buf.subarray(Math.max(0, offset - sent)));
          sent += buf.length;
        }
        if (etags)
          requireMedia(
            etags[i - 1]?.part === i &&
              etags[i - 1].etag === '"' + partSum.digest("hex") + '"',
            409,
          );
      }
      await handle?.sync();
    } finally {
      await handle?.close();
    }
    const hash = sum.digest("hex");
    const path = complete ? final : temp;
    // A missing checksum from the provider is verified by streaming back.
    requireMedia(
      sent === s.size &&
        (await info(path))?.size === sent &&
        (await hashFile(path)) === hash,
      409,
    );
    if (!complete) await rename(temp, final);
    return { driveId, hash };
  }
  // Avoid hashing a GiB again for every seek. A change of inode, time or
  // size invalidates the short read cache. Destructive checks never use it.
  const recent = new Map<string, { stamp: string; until: number }>();
  async function original(s: AssetState, allowRecent = false) {
    requireMedia(s.connected && s.driveId === identity(s) && s.hash, 409);
    const file = join(vault, s.driveId);
    const meta = await info(file);
    requireMedia(meta && meta.size === s.size, 409);
    const stamp = [s.hash, meta.ino, meta.ctimeMs, meta.mtimeMs].join("/");
    const prev = recent.get(file);
    if (
      !allowRecent ||
      !prev ||
      prev.stamp !== stamp ||
      prev.until <= Date.now()
    ) {
      requireMedia((await hashFile(file)) === s.hash, 409);
      if (recent.size >= 32) recent.delete(recent.keys().next().value!);
      recent.set(file, { stamp, until: Date.now() + 60_000 });
    }
    return file;
  }
  async function toTrash(s: AssetState) {
    requireMedia(s.connected, 503);
    const id = identity(s);
    const target = join(trash, id);
    if (s.driveId) {
      requireMedia(id === s.driveId, 409);
      if (!(await info(target))) await rename(await original(s), target);
      requireMedia(
        !(await info(join(vault, id))) && (await hashFile(target)) === s.hash,
        409,
      );
    } else {
      // A lost transfer ACK can leave a complete file without a receipt.
      // Only an explicit cancellation of this exact upload reaches here.
      for (const suffix of ["", ".resuming"]) {
        const source = join(vault, id + suffix);
        if (await info(source)) await rename(source, target + suffix);
      }
    }
  }
  function preview(key: string) {
    requireMedia(
      /^v1\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|mp4)$/.test(key),
      409,
    );
    return join(cache, ...key.split("/").slice(-1));
  }
  const output = (type: "poster" | "playback") =>
    join(work, randomUUID() + (type === "poster" ? ".jpg" : ".mp4"));
  async function publish(
    source: string,
    key: string,
    receipt: string,
    bytes: number,
  ): Promise<AssetFile> {
    const hash = await hashFile(source);
    const dest = preview(key);
    requireMedia(!(await info(dest)), 409);
    await rename(source, dest);
    return { key, receipt, hash, bytes };
  }
  return {
    init,
    exclusive,
    parts,
    put,
    transfer,
    dropStage,
    original,
    toTrash,
    preview,
    partPath,
    clearAssembly: async (s: AssetState) => {
      for(const suffix of ["", ".resuming"]) await removeFile(join(vault, identity(s)+suffix));
    },
    output,
    publish,
  };
}
