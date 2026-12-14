import type { Place, PlaceCategory, PlaceReview } from "./model";

export type Point = { lat: number; lng: number };
export type Viewport = { center: Point; zoom: number };
export const cities = {
  대전: { lat: 36.35042, lng: 127.38455 },
  대구: { lat: 35.8714, lng: 128.6014 },
};
export const visitGroups = [
  "전체",
  "가고 싶어요",
  "다녀왔어요",
  "또 가고 싶어요",
] as const;
export type Filters = {
  category: PlaceCategory | "전체";
  visit: (typeof visitGroups)[number];
  author: string;
};
export const emptyFilters: Filters = {
  category: "전체",
  visit: "전체",
  author: "",
};
export const normalize = (value: string) =>
  value
    .normalize("NFKC")
    .toLocaleLowerCase("ko-KR")
    .replace(/[\p{Z}\s\p{P}]/gu, "");
export function matchPlace(p: Place, query: string) {
  const text = normalize(
    [p.name, p.category, p.address, p.memo, p.menu].join(" "),
  );
  return query
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(normalize(word)));
}
export function filterPlaces(places: Place[], query: string, filters: Filters) {
  return places.filter(
    (p) =>
      (!filters.author || p.author_id === filters.author) &&
      (filters.category === "전체" || filters.category === p.category) &&
      (filters.visit === "전체" ||
        (filters.visit === "가고 싶어요"
          ? !p.visited_on
          : filters.visit === "다녀왔어요"
            ? !!p.visited_on
            : p.revisit)) &&
      matchPlace(p, query),
  );
}
export function located(p: {
  lat: number | null;
  lng: number | null;
}): p is Point {
  return (
    p.lat !== null &&
    p.lng !== null &&
    Number.isFinite(p.lat) &&
    Number.isFinite(p.lng) &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180
  );
}
export function fitPlaces(places: Place[]): Viewport {
  const pins = places.filter((p): p is Place & Point => located(p));
  if (!pins.length) return { center: cities.대전, zoom: 13 };
  let north = -90,
    south = 90,
    east = -180,
    west = 180;
  for (const p of pins) {
    north = Math.max(north, p.lat);
    south = Math.min(south, p.lat);
    east = Math.max(east, p.lng);
    west = Math.min(west, p.lng);
  }
  // Reserve room for pins and floating controls on narrow phones.
  const center = { lat: (north + south) / 2, lng: (east + west) / 2 };
  const span = Math.max(
    east - west,
    (north - south) / Math.max(0.05, Math.cos((center.lat * Math.PI) / 180)),
    0.0001,
  );
  return {
    center,
    zoom: Math.min(16, Math.max(6, Math.floor(Math.log2(195 / span)))),
  };
}
export function nearbyDuplicate(
  places: Place[],
  candidate: Pick<Place, "name" | "address" | "lat" | "lng" | "naver_url">,
  except?: string,
) {
  const name = normalize(candidate.name);
  return places.find((p) => {
    if (p.id === except) return false;
    if (candidate.naver_url && p.naver_url === candidate.naver_url) return true;
    const other = normalize(p.name);
    if (!name || !other) return false;
    const exact = name === other;
    if (
      !exact &&
      (Math.min(name.length, other.length) < 2 ||
        (!name.startsWith(other) && !other.startsWith(name)))
    )
      return false;
    if (located(p) && located(candidate)) {
      const metres =
        Math.hypot(
          p.lat - candidate.lat,
          (p.lng - candidate.lng) * Math.cos((candidate.lat * Math.PI) / 180),
        ) * 111320;
      return metres <= 90;
    }
    return candidate.address && p.address
      ? normalize(candidate.address) === normalize(p.address)
      : exact;
  });
}
export function ratingsFor(reviews: PlaceReview[]) {
  const sums = new Map<string, { total: number; count: number }>();
  for (const r of reviews) {
    const s = sums.get(r.place_id) ?? { total: 0, count: 0 };
    s.total += r.rating;
    s.count++;
    sums.set(r.place_id, s);
  }
  return new Map(
    [...sums].map(([id, s]) => [id, (s.total / s.count).toFixed(1)]),
  );
}
