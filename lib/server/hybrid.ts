import { assets, type AssetRpc, type AssetState } from "./assets.ts";
import { budget, BudgetError, type BudgetRpc } from "./budget.ts";
import { localDriveConfig } from "./driveLocal.ts";
import {
  disk,
  hashFile,
  info,
  removeFile,
  stageId,
  uuid,
} from "./mockMedia.ts";
import { requireMedia } from "./r2.ts";
import { probeSource, transcode } from "./transcode.ts";

type Options = {
  root: string;
  rpc?: AssetRpc;
  ledger?: BudgetRpc;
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

export async function hybridWorker({
  root,
  rpc,
  ledger,
  encode = transcode,
  probe = probeSource,
}: Options) {
  const files = disk(root);
  await files.init();
  async function source(s: AssetState) {
    try {
      return await files.original(s);
    } catch {
      throw new OriginalUnavailable();
    }
  }
  async function fail(s: AssetState, error: unknown) {
    const status =
      error instanceof BudgetError
        ? "blocked"
        : error instanceof OriginalUnavailable
          ? "reconnect"
          : "failed";
    // If the completion ACK was lost, the old lease no longer owns the job.
    await assets("fail", { ...jobIdentity(s), status }, rpc).catch(() => {});
    return status;
  }
  async function clean(manual = false) {
    let freed = 0;
    for (let i = 0; i < 128; i++) {
      const usage = await budget("status", {}, ledger);
      if (
        usage.stale ||
        usage.blocked.includes("b") ||
        usage.blocked.includes("unknown")
      )
        break;
      if (!manual && !usage.purge && !i) break;
      if (usage.bytes + usage.reserved <= 7_000_000_000) break;
      const s = await assets("candidate", {}, rpc);
      if (!s) break;
      let deleting = false;
      try {
        await files.exclusive(s.id, async () => {
          const file = s.playback;
          requireMedia(
            file &&
              s.attached &&
              s.preset === "720p-v1" &&
              s.status === "ready" &&
              !s.cover,
            409,
          );
          await budget("consume", { b: 2 }, ledger); // HEAD before and after DELETE
          const path = files.preview(file.key);
          requireMedia(
            (await info(path))?.size === file.bytes &&
              (await hashFile(path)) === file.hash,
            409,
          );
          await source(s);
          await assets(
            "purge",
            {
              ...jobIdentity(s),
              hash: s.hash,
              driveId: s.driveId,
              version: s.version,
            },
            rpc,
          );
          deleting = true;
          await removeFile(path);
          await budget("remove", { id: file.budgetId }, ledger);
          await assets("complete", jobIdentity(s), rpc);
          freed += file.bytes;
        });
      } catch (error) {
        // Never automatically retry destructive work after an uncertain ACK.
        if (deleting) throw error;
        await fail(s, error);
        if (error instanceof BudgetError) break;
      }
    }
    return freed;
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
    const max =
      kind === "poster"
        ? 524288
        : playbackCap((await probe(original)).duration);
    const id = [kind, s.id, s.version, s.preset, s.token].join(":");
    const key =
      "v1/" + s.id + "/" + s.token + (kind === "poster" ? ".jpg" : ".mp4");
    const output = files.output(kind);
    // Scratch files are on the separate worker disk. Only one object is
    // published to the R2 emulator, under a non-reusable generation key.
    await budget(
      "reserve",
      { id, bytes: max, a: 1, b: 1, category: kind },
      ledger,
    );
    let published = false;
    try {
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
        await source(current);
        await budget("assert", { id, bytes: result.bytes, a: 1 }, ledger);
        const file = await files.publish(output, key, id, result.bytes);
        published = true;
        await budget("consume", { id, b: 1 }, ledger);
        requireMedia((await hashFile(files.preview(key))) === file.hash, 409);
        await budget(
          "commit",
          { id, bytes: file.bytes, category: kind },
          ledger,
        );
        await assets("complete", { ...jobIdentity(s), file }, rpc);
      });
    } finally {
      await removeFile(output);
      if (!published) await budget("release", { id }, ledger);
      // If publication succeeded but the receipt is uncertain, keep the file
      // and charge, even after expiry. Reconcile against the private ledger.
    }
  }
  async function cleanup(s: AssetState) {
    await files.exclusive(s.id, async () => {
      const current = await assets("inspect", fileIdentity(s), rpc);
      if (s.job === "stage") {
        if (current.status !== "deleted") {
          requireMedia(current.attached, 409);
          await source(current);
        } else if (!current.driveId) {
          // Only an explicitly cancelled, unregistered upload can get here.
          await files.toTrash(current);
        }
        await budget("consume", { b: 1 }, ledger);
        await files.dropStage(s);
        await budget("remove", { id: stageId(s.id) }, ledger);
      } else {
        requireMedia(current.status === "deleted", 409);
        if (s.job === "trash") await files.toTrash(current);
        else if (s.job === "unlink" && s.target) {
          const file = current[s.target];
          requireMedia(file, 409);
          await budget("consume", { b: 1 }, ledger);
          await removeFile(files.preview(file.key));
          await budget("remove", { id: file.budgetId }, ledger);
        } else throw new Error("Invalid job");
      }
      await assets("complete", jobIdentity(s), rpc);
    });
  }
  async function runOnce() {
    const s = await assets("claim", {}, rpc);
    if (!s) return null;
    try {
      if (s.job === "poster" || s.job === "playback") await convert(s, s.job);
      else await cleanup(s);
      return { job: s.job, status: "done" };
    } catch (e) {
      return { job: s.job, status: await fail(s, e) };
    }
  }
  return { runOnce, clean };
}

export async function cleanPlayback(manual = false): Promise<number> {
  if (process.env.SAITNAL_DRIVE_MOCK !== "1") return 0;
  const worker = await hybridWorker(localDriveConfig());
  return worker.clean(manual);
}
