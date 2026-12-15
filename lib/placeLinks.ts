import type { Media, PlaceMedia, PlacePlanLink, Plan, Space } from "./model";

// Only explicit connections contribute to the album. Route snapshots can
// share a place_id but are independent historical records.
export function indexLinkedPlans(
  photos: readonly PlaceMedia[],
  dates: readonly PlacePlanLink[],
) {
  const byPlace = new Map<string, Set<string>>();
  for (const link of dates) {
    const plans = byPlace.get(link.place_id) ?? new Set<string>();
    plans.add(link.plan_id);
    byPlace.set(link.place_id, plans);
  }
  const byMedia = new Map<string, Set<string>>();
  for (const photo of photos) {
    const plans = byPlace.get(photo.place_id);
    if (!plans) continue;
    const ids = byMedia.get(photo.media_id) ?? new Set<string>();
    for (const id of plans) ids.add(id);
    byMedia.set(photo.media_id, ids);
  }
  return byMedia;
}

// Each refresh creates an immutable Space. Build each lookup only once,
// even when rendering a long list and switching category chips.
const cache = new WeakMap<
  Space,
  {
    photos: Map<string, Media[]>;
    dates: Map<string, Plan[]>;
  }
>();

function lookups(space: Space) {
  const cached = cache.get(space);
  if (cached) return cached;
  const photos = new Map<string, Media[]>();
  const dates = new Map<string, Plan[]>();
  const media = new Map(space.media.map((item) => [item.id, item]));
  const plans = new Map(space.plans.map((item) => [item.id, item]));
  for (const link of [...space.placeMedia].sort(
    (a, b) =>
      Number(b.is_cover) - Number(a.is_cover) ||
      b.created_at.localeCompare(a.created_at) ||
      b.id.localeCompare(a.id),
  )) {
    const item = media.get(link.media_id);
    if (!item || !item.mime.startsWith("image/")) continue;
    const rows = photos.get(link.place_id) ?? [];
    rows.push(item);
    photos.set(link.place_id, rows);
  }
  for (const link of space.placePlanLinks) {
    const plan = plans.get(link.plan_id);
    if (plan?.kind !== "date" || !plan.start_day) continue;
    const rows = dates.get(link.place_id) ?? [];
    rows.push(plan);
    dates.set(link.place_id, rows);
  }
  for (const rows of dates.values()) {
    rows.sort(
      (a, b) =>
        b.start_day!.localeCompare(a.start_day!) || a.id.localeCompare(b.id),
    );
  }
  const result = { photos, dates };
  cache.set(space, result);
  return result;
}

export function photosForPlace(space: Space, placeId: string) {
  return lookups(space).photos.get(placeId) ?? [];
}

export function plansForPlace(space: Space, placeId: string) {
  return lookups(space).dates.get(placeId) ?? [];
}
