import type { GoogleDrive } from "./googleDrive.ts";
import { assets, type AssetRpc, type AssetState } from "./assets.ts";
import { disk, hashFile, info, removeFile, uuid } from "./mockMedia.ts";
import { requireMedia } from "./mediaGuard.ts";
import { probeSource, transcode } from "./transcode.ts";

type Options = {
  root: string;
  rpc?: AssetRpc;
  cloud?: GoogleDrive;
  encode?: typeof transcode;
  probe?: typeof probeSource;
};
export const playbackCap = (seconds: number) => {
  requireMedia(seconds > 0 && Number.isFinite(seconds), 415);
  return Math.min(1_073_741_824, Math.ceil(seconds * 312_500) + 262_144);
};
const fileIdentity = (s: AssetState) => ({ owner: s.owner, id: s.id });
const jobIdentity = (s: AssetState) => ({
  id: s.id,
  job: s.job,
  token: s.token,
});
class OriginalUnavailable extends Error {}

export async function driveWorker({
  root,
  rpc,
  cloud,
  encode = transcode,
  probe = probeSource,
}: Options) {
  const files = disk(root);
  await files.init();
  async function source(s: AssetState) {
    try {
      if (!cloud) return await files.original(s);
      requireMedia(s.connected && s.hash && s.driveId, 409);
      const r = await cloud.verified(s.room, s.id, s.hash, s.size, s.driveId);
      const local = files.output("playback") + ".source";
      await cloud.download(s.room, r, local);
      return local;
    } catch {
      throw new OriginalUnavailable();
    }
  }
  async function fail(s: AssetState, error: unknown) {
    const status =
      error instanceof OriginalUnavailable ? "reconnect" : "failed";
    // If the completion ACK was lost, the old lease no longer owns the job.
    await assets("fail", { ...jobIdentity(s), status }, rpc).catch(() => {});
    return status;
  }
  async function convert(s: AssetState, kind: "poster" | "playback") {
    requireMedia(
      s.attached &&
        s.status !== "deleted" &&
        s.preset === "720p-v1" &&
        uuid(s.token),
      409,
    );
    const original = await source(s);
    const output = files.output(kind);
    try {
      const max =
        kind === "poster"
          ? 524288
          : playbackCap((await probe(original)).duration);
      const id = [kind, s.id, s.version, s.preset, s.token].join(":");
      const key =
        "v1/" + s.id + "/" + s.token + (kind === "poster" ? ".jpg" : ".mp4");
      const result = await encode(original, output, kind, max);
      requireMedia(
        result.bytes > 0 &&
          result.bytes <= max &&
          (await info(output))?.size === result.bytes,
        409,
      );
      await files.exclusive(s.id, async () => {
        const current = await assets("inspect", fileIdentity(s), rpc);
        requireMedia(
          current.attached &&
            current.status !== "deleted" &&
            current.hash === s.hash &&
            current.version === s.version,
          409,
        );
        let file;
        if (cloud) {
          requireMedia(
            current.connected && current.driveId && current.hash,
            409,
          );
          await cloud.verified(
            s.room,
            s.id,
            current.hash,
            s.size,
            current.driveId,
          );
          const video = s.mime.startsWith("video/");
          const dirs =
            kind === "poster"
              ? ["Thumbnails", video ? "Videos" : "Photos"]
              : ["Videos", "Playback", new Date().toISOString().slice(0, 4)];
          const proof = await cloud.store(
            s.room,
            key,
            output,
            kind === "poster" ? "image/jpeg" : "video/mp4",
            dirs,
            s.id + (kind === "poster" ? ".jpg" : ".mp4"),
          );
          file = { key, receipt: id, hash: proof.hash, bytes: proof.bytes };
        } else {
          await source(current);
          file = await files.publish(output, key, id, result.bytes);
          requireMedia((await hashFile(files.preview(key))) === file.hash, 409);
        }
        await assets("complete", { ...jobIdentity(s), file }, rpc);
      });
    } finally {
      await removeFile(output);
      if (cloud) await removeFile(original);
    }
  }
  async function cleanup(s: AssetState) {
    await files.exclusive(s.id, async () => {
      const current = await assets("inspect", fileIdentity(s), rpc);
      if (s.job === "stage") {
        if (current.status !== "deleted") {
          requireMedia(current.attached, 409);
          if (cloud) {
            requireMedia(
              current.connected && current.hash && current.driveId,
              409,
            );
            await cloud.verified(
              current.room,
              current.id,
              current.hash,
              current.size,
              current.driveId,
            );
          } else await source(current);
        } else if (!current.driveId) {
          if (cloud) await cloud.trash(s.room, s.id);
          else await files.toTrash(current);
        }
        await files.dropStage(s);
        if (cloud) await files.clearAssembly(s);
      } else {
        requireMedia(current.status === "deleted", 409);
        if (s.job === "trash") {
          if (cloud)
            await cloud.trash(s.room, s.id, current.hash, current.driveId);
          else await files.toTrash(current);
        } else if (s.job === "unlink" && s.target) {
          const file = current[s.target];
          requireMedia(file, 409);
          if (cloud) await cloud.trash(s.room, file.key, file.hash);
          else await removeFile(files.preview(file.key));
        } else throw new Error("Invalid job");
      }
      await assets("complete", jobIdentity(s), rpc);
    });
  }
  async function runOnce() {
    const s = await assets("claim", {}, rpc);
    if (!s) return null;
    requireMedia(s.provider === (cloud ? "google-drive" : "mock-drive"), 409);
    try {
      if (s.job === "poster" || s.job === "playback") await convert(s, s.job);
      else await cleanup(s);
      return { job: s.job, status: "done" };
    } catch (e) {
      return { job: s.job, status: await fail(s, e) };
    }
  }
  return { runOnce };
}
