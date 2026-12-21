import { check, db } from "./db";
import type { Place, PlaceReview } from "./model";

export type PlaceInput = Pick<
  Place,
  | "name"
  | "address"
  | "lat"
  | "lng"
  | "naver_url"
  | "price"
  | "menu"
  | "memo"
  | "category"
  | "revisit"
  | "visited_on"
>;
const stale = () => new Error("다른 기기에서 변경한 기록이에요. 다시 열고 확인해 주세요.");

async function edit(place: Place, fields: Partial<PlaceInput>) {
  const row = check(
    await db()
      .from("places")
      .update(fields)
      .eq("id", place.id)
      .eq("revision", place.revision)
      .select("*")
      .maybeSingle(),
  ) as Place | null;
  if (!row) throw stale();
  return row;
}
export async function savePlace(
  input: PlaceInput,
  couple_id: string,
  id: string,
  existing?: Place,
) {
  if (existing) return edit(existing, input);
  const result = await db()
    .from("places")
    .insert({ ...input, couple_id, id })
    .select("*")
    .single();
  // If a confirmation was lost, keep the same form UUID and never insert twice.
  if (result.error?.code === "23505") {
    const found = check(
      await db().from("places").select("*").eq("id", id).maybeSingle(),
    ) as Place | null;
    if (
      found &&
      Object.entries(input).every(([key, value]) => found[key as keyof PlaceInput] === value)
    )
      return found;
    throw stale();
  }
  const row = check(result) as Place | null;
  if (!row) throw stale();
  return row;
}
export function movePlace(place: Place, point: { lat: number; lng: number }) {
  return edit(place, { lat: point.lat, lng: point.lng });
}
export function updateVisit(place: Place, visited_on: string | null, revisit: boolean) {
  return edit(place, { visited_on, revisit: !!visited_on && revisit });
}
export async function saveReview(
  place: Place,
  existing: PlaceReview | undefined,
  input: Pick<PlaceReview, "rating" | "body" | "menu">,
  visited?: string,
) {
  if (!place.visited_on && visited) {
    const result = await db().rpc("save_visit_review", {
      place_key: place.id,
      seen_revision: place.revision,
      visited,
      stars: input.rating,
      impression: input.body,
      dish: input.menu,
    });
    if (result.error?.code === "40001") throw stale();
    check(result);
    return;
  }
  if (!place.visited_on) throw new Error("먼저 방문일을 기록해 주세요.");
  const table = db().from("place_reviews");
  const action = existing
    ? table.update(input).eq("id", existing.id).eq("revision", existing.revision)
    : table.insert({
        ...input,
        couple_id: place.couple_id,
        place_id: place.id,
      });
  if (!check(await action.select("id").maybeSingle())) throw stale();
}
export async function removeReview(review: PlaceReview) {
  if (
    !check(
      await db()
        .from("place_reviews")
        .delete()
        .eq("id", review.id)
        .eq("revision", review.revision)
        .select("id")
        .maybeSingle(),
    )
  )
    throw stale();
}
async function archive(place: Place, verb: "archive_place" | "restore_place") {
  if (
    check(
      await db().rpc(verb, {
        place_id: place.id,
        expected_revision: place.revision,
      }),
    ) !== true
  )
    throw stale();
}
export const archivePlace = (p: Place) => archive(p, "archive_place");
export const restorePlace = (p: Place) => archive(p, "restore_place");
export async function archivedPlaces() {
  return (check(await db().rpc("archived_places")) ?? []) as Place[];
}

export async function recordVisit(place: Place, input: {
  visited: string; again: boolean; stars: number | null; impression: string;
  dish: string; date_key: string | null; media_keys: string[];
}) {
  const result = await db().rpc("record_place_visit", {
    place_key: place.id,
    seen_revision: place.revision,
    ...input,
  });
  if (result.error?.code === "40001") throw stale();
  if (check(result) !== place.id) throw stale();
}
