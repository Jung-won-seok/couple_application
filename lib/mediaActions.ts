import { db, bucket, check } from "./db";
import { drainCleanup } from "./album";
import { mediaCommand } from "./r2Client";
import type { Media } from "./model";

export async function toggleFavorite(item: Media) {
  check(
    await db()
      .from("media")
      .update({ favorite: !item.favorite })
      .eq("id", item.id)
      .eq("favorite", item.favorite)
      .select("id")
      .single(),
  );
}

// Serialize retries with the same member's new deletions. A second call must
// read the queue again even when the previous pass was already in flight.
const pending = new Map<string, Promise<boolean>>();
export const RETRY_CLEANUP = "saitnal:retry-cleanup";
export function retryCleanupLater(uid: string) {
  window.dispatchEvent(new CustomEvent(RETRY_CLEANUP, { detail: uid }));
}
export function flushCleanup(uid: string): Promise<boolean> {
  const work = (pending.get(uid) ?? Promise.resolve()).then(() =>
    drainCleanup(
      uid,
      async () =>
        check(
          await db()
            .from("media_cleanup")
            .select("id,path,thumbnail_path,author_id,couple_id")
            .eq("author_id", uid)
            .order("id")
            .limit(40),
        ) ?? [],
      async (paths) => {
        check(await bucket().remove(paths));
      },
      async (ids) =>
        (
          check(
            await db()
              .from("media_cleanup")
              .delete()
              .eq("author_id", uid)
              .in("id", ids)
              .select("id"),
          ) ?? []
        ).map((row) => row.id),
      async (id) => {
        const result = await mediaCommand(uid)<{ ok: boolean }>({
          action: "cleanup",
          id,
        });
        if (!result.ok) throw new Error("정리 대기 중");
      },
    ),
  );
  pending.set(uid, work);
  void work.then((done) => {
    if (pending.get(uid) !== work) return;
    pending.delete(uid);
    if (!done) retryCleanupLater(uid);
  });
  return work;
}
