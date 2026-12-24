// Deliberately outside the HTTP app. No file names, credentials or URLs in logs.
import { createClient } from "@supabase/supabase-js";
import { createWriteStream } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { pathToFileURL } from "node:url";
import { gatewayConfig } from "../lib/server/driveLocal.ts";
import { googleConfig } from "../lib/server/googleDrive.ts";
import { hashFile, info, uuid } from "../lib/server/mockMedia.ts";
import { requireMedia } from "../lib/server/mediaGuard.ts";
import { probeSource } from "../lib/server/transcode.ts";

export async function migrateAlbum({
  rpc,
  read,
  cloud,
  root,
  mode = "dry-run",
  filter,
  probe = probeSource,
}) {
  const { items, pending, unlinkedCover } = await rpc("inventory", {});
  const stats = {
    mode,
    total: items.length,
    pending,
    unlinkedCover,
    active: 0,
    missingConsent: 0,
    bytes: 0,
    verified: 0,
    changed: 0,
  };
  requireMedia(["dry-run", "copy", "switch", "rollback"].includes(mode));
  for (const item of items) {
    if (filter && item.id !== filter) continue;
    if (item.active) stats.active++;
    if (!item.ready) stats.missingConsent++;
    stats.bytes += Number(item.size || 0);
    if (mode === "dry-run" || (mode === "rollback") !== item.active) continue;
    requireMedia(!pending && (mode === "rollback" || item.ready), 409);
    requireMedia(
      uuid(item.id) &&
        uuid(item.room) &&
        item.path.startsWith(item.room + "/") &&
        /^[a-f0-9-]+\/[a-f0-9-]+\/[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/.test(
          item.path,
        ),
      403,
    );
    const tmp = await mkdtemp(join(root, "import-"));
    try {
      const source = join(tmp, "source");
      await pipeline(
        Readable.fromWeb(await read(item.path)),
        createWriteStream(source, { mode: 0o600, flags: "wx" }),
      );
      const size = (await info(source)).size;
      const hash = await hashFile(source);
      requireMedia(
        size &&
          (!item.size || item.size === size) &&
          (!item.hash || item.hash === hash),
        409,
      );
      if (mode === "rollback") {
        requireMedia(
          item.hash === hash &&
            (await rpc("rollback", { id: item.id, hash })) === true,
          409,
        );
        stats.changed++;
        continue;
      }
      const meta = await probe(source);
      const video = item.mime.startsWith("video/");
      requireMedia(
        meta.width && meta.height && (!video || meta.duration > 0),
        415,
      );
      const [year, month] = item.day.split("-");
      const uploaded = await cloud.store(
        item.room,
        item.id,
        source,
        item.mime,
        video ? ["Videos", "Originals", year] : ["Photos", year, month],
        item.id + "." + item.path.split(".").pop(),
      );
      requireMedia(uploaded.hash === hash && uploaded.bytes === size, 409);
      await cloud.verified(item.room, item.id, hash, size, uploaded.driveId);
      stats.verified++;
      if (mode === "switch") {
        requireMedia(
          (await rpc("switch", {
            id: item.id,
            path: item.path,
            hash,
            size,
            driveId: uploaded.driveId,
          })) === true,
          409,
        );
        stats.changed++;
      }
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  return stats;
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    const mode = args[0] || "dry-run";
    const filter = args.find((arg) => arg.startsWith("--id="))?.slice(5);
    requireMedia(!filter || uuid(filter));
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    requireMedia(
      url && key && process.env.SAITNAL_IMPORT_PROJECT === new URL(url).host,
      403,
    );
    const db = createClient(url, key, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
    const rpc = async (operation, payload) => {
      const { data, error } = await db.rpc("drive_import", {
        operation,
        payload,
      });
      if (error) throw Error("Private import unavailable");
      return data;
    };
    let cloud, root;
    if (mode !== "dry-run") {
      requireMedia(
        args.includes("--confirm-" + mode) &&
          (filter || args.includes("--all")),
        403,
      );
      const cfg = gatewayConfig();
      requireMedia(!cfg.mock, 403);
      cloud = mode === "rollback" ? undefined : googleConfig(cfg);
      root = cfg.root;
    }
    const read = async (path) => {
      const { data, error } = await db.storage
        .from("saitnal-media")
        .download(path);
      requireMedia(!error && data, 409);
      return data.stream();
    };
    console.log(await migrateAlbum({ rpc, read, cloud, root, mode, filter }));
  } catch {
    console.error(
      "Import stopped. Check project, explicit mode, original, approval, consent and verification. Source objects were not removed.",
    );
    process.exitCode = 1;
  }
}
