import type { Media, RecentAlbum, Space } from "./model";

export type AlbumEntry = Pick<Media, "id" | "plan_id" | "mime">;

// Never load video originals in a grid. Legacy photos without size
// metadata can still be shown before their first thumbnail is generated.
export function previewPath(item: Media) {
  return (
    item.thumbnail_path ||
    (item.mime.startsWith("video/") ||
    item.file_size ||
    item.path.split("/")[2] === "drive"
      ? null
      : item.path)
  );
}

function planIds(item: AlbumEntry, linked?: Space["linkedPlans"]) {
  const ids = new Set(linked?.get(item.id));
  if (item.plan_id) ids.add(item.plan_id);
  return ids;
}

export function belongsToPlan(
  item: AlbumEntry,
  id: string | null,
  linked?: Space["linkedPlans"],
) {
  const viaPlace = linked?.get(item.id);
  return id === null
    ? !item.plan_id && !viaPlace?.size
    : item.plan_id === id || !!viaPlace?.has(id);
}

// Without a calendar this is the original upload-order album index. Home
// supplies scheduled dates and ranks whole groups before limiting to four.
export function recentAlbums(
  newestFirst: readonly AlbumEntry[],
  calendar?: {
    plans: Space["plans"];
    today: string;
    linked: Space["linkedPlans"];
  },
) {
  const days = new Map<string, string>();
  if (calendar) {
    for (const p of calendar.plans) {
      if (p.kind === "date" && p.start_day && p.start_day <= calendar.today) {
        days.set(p.id, p.start_day);
      }
    }
  }
  const dates = new Map<string, RecentAlbum>();
  let unlinked: RecentAlbum | undefined;
  const seen = new Set<string>();
  for (const item of newestFirst) {
    const { id, mime } = item;
    const ids = planIds(item, calendar?.linked);
    for (const planId of ids.size ? ids : [null]) {
      if (calendar && (!planId || !days.has(planId))) continue;
      const membership = JSON.stringify([planId, id]);
      if (seen.has(membership)) continue;
      seen.add(membership);
      let group = planId ? dates.get(planId) : unlinked;
      if (!group) {
        if (!calendar && planId && dates.size >= 4) continue;
        group = { planId, coverId: id, photos: 0, videos: 0 };
        if (calendar) group.coverIds = [];
        if (planId) dates.set(planId, group);
        else unlinked = group;
      }
      if (mime.startsWith("video/")) group.videos++;
      else {
        if (!group.photos) group.coverId = id;
        if (group.coverIds && group.coverIds.length < 3)
          group.coverIds.push(id);
        group.photos++;
      }
    }
  }
  const result = [...dates.values()];
  if (calendar) {
    return result
      .sort(
        (a, b) =>
          Number(!a.photos) - Number(!b.photos) ||
          days.get(b.planId!)!.localeCompare(days.get(a.planId!)!) ||
          a.planId!.localeCompare(b.planId!),
      )
      .slice(0, 4);
  }
  if (unlinked) result.push(unlinked);
  return result;
}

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

export function albumGroups(
  media: Media[],
  filter: Filter,
  order: Order,
  planId?: string | null,
  linked?: Space["linkedPlans"],
) {
  const scope =
    planId === undefined
      ? media
      : media.filter((m) => belongsToPlan(m, planId, linked));
  const records = scope.filter((m) => {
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
    const ids = byPlan ? planIds(m, linked) : new Set([day(m)]);
    for (const key of ids.size ? ids : ["unlinked"]) {
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(m);
    }
  }
  // Flatten only after grouping so a swipe always follows the visible grid.
  return {
    scope,
    groups,
    records: [...new Set(Array.from(groups.values()).flat())],
  };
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
  cleanupR2?: (id: string) => Promise<void>,
) {
  try {
    while (true) {
      const jobs = await read();
      if (!jobs.length) return true;
      const paths = new Set<string>();
      const local: string[] = [];
      const remote: string[] = [];
      for (const job of jobs) {
        if (uid !== job.author_id) return false;
        const prefix = job.couple_id + "/" + uid + "/";
        const r2 = job.path.startsWith(prefix + "r2/");
        for (const path of [job.path, job.thumbnail_path]) {
          if (!path) continue;
          if (
            !path.startsWith(prefix) ||
            path.includes("..") ||
            path.startsWith(prefix + "drive/")
          )
            return false;
          if (path.startsWith(prefix + "r2/") !== r2) return false;
          if (!r2) paths.add(path);
        }
        (r2 ? remote : local).push(job.id);
      }
      if (local.length) {
        await remove([...paths]);
        const done = await acknowledge(local);
        if (!local.every((id) => done.includes(id))) return false;
      }
      // Only the authenticated server can remove and acknowledge an R2 job.
      // It resolves the original and poster paths from its own queue.
      for (const id of remote) {
        if (!cleanupR2) return false;
        await cleanupR2(id);
      }
    }
  } catch {
    return false;
  }
}
