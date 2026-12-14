import type { Media } from "./model";

export const albums = [
  "전체",
  "사진",
  "동영상",
  "인생네컷",
  "데이트별",
  "즐겨찾기",
] as const;
export type Filter = (typeof albums)[number];
export type Order = "최신순" | "오래된 순" | "등록순";

export function albumGroups(media: Media[], filter: Filter, order: Order) {
  const records = media.filter((m) => {
    if (filter === "사진") return m.mime.startsWith("image/");
    if (filter === "동영상") return m.mime.startsWith("video/");
    if (filter === "인생네컷") return m.fourcut;
    if (filter === "즐겨찾기") return m.favorite;
    return true;
  });
  const byPlan = filter === "데이트별";
  const day = (m: Media) =>
    order === "등록순"
      ? new Date(Date.parse(m.created_at) + 9 * 3600000)
          .toISOString()
          .slice(0, 10)
      : m.day;
  const direction = order === "오래된 순" ? 1 : -1;
  records.sort(
    (a, b) =>
      direction *
      ((order === "등록순" ? 0 : a.day.localeCompare(b.day)) ||
        Date.parse(a.created_at) - Date.parse(b.created_at) ||
        a.id.localeCompare(b.id)),
  );
  const groups = new Map<string, Media[]>();
  for (const m of records) {
    const key = byPlan ? m.plan_id || "unlinked" : day(m);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(m);
  }
  // Flatten only after grouping so a swipe always follows the visible grid.
  return { groups, records: Array.from(groups.values()).flat() };
}

export function durationText(seconds: number | null) {
  if (!seconds || !Number.isFinite(seconds) || seconds < 0) return "";
  const total = Math.max(1, Math.floor(seconds));
  const digits = (n: number) => String(n).padStart(2, "0");
  return (
    (total >= 3600 ? Math.floor(total / 3600) + ":" : "") +
    digits(Math.floor(total / 60) % 60) +
    ":" +
    digits(total % 60)
  );
}

export function canRemove(item: Media, uid: string, cover: string | null) {
  return (
    item.author_id === uid &&
    (!cover || (cover !== item.path && cover !== item.thumbnail_path))
  );
}

export type Cleanup = Pick<
  Media,
  "author_id" | "couple_id" | "id" | "path" | "thumbnail_path"
>;

// The durable queue is created by a DB trigger. Never acknowledge a batch on
// Storage failure. RLS checks the physical objects again before allowing ACK.
export async function drainCleanup(
  uid: string,
  read: () => Promise<Cleanup[]>,
  remove: (paths: string[]) => Promise<void>,
  acknowledge: (ids: string[]) => Promise<string[]>,
) {
  try {
    while (true) {
      const jobs = await read();
      if (!jobs.length) return true;
      const paths = new Set<string>();
      for (const job of jobs) {
        if (uid !== job.author_id) return false;
        const prefix = job.couple_id + "/" + uid + "/";
        for (const path of [job.path, job.thumbnail_path]) {
          if (!path) continue;
          if (!path.startsWith(prefix) || path.includes("..")) return false;
          paths.add(path);
        }
      }
      await remove([...paths]);
      const done = await acknowledge(jobs.map((job) => job.id));
      if (!jobs.every((job) => done.includes(job.id))) return false;
    }
  } catch {
    return false;
  }
}
