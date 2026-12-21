import type { Place, PlaceCategory, PlaceReview } from "./model";
import type { PlaceInput } from "./placeActions";

// Latitude and longitude, and visit day and revisit flag, are indivisible.
// A stale form must never replace a partner's changes to untouched fields.
const fieldGroups = [
  ["장소명", "name"],
  ["카테고리", "category"],
  ["주소", "address"],
  ["핀 위치", "lat", "lng"],
  ["공유 링크", "naver_url"],
  ["대표 메뉴", "menu"],
  ["가격대", "price"],
  ["메모", "memo"],
  ["방문 기록", "visited_on", "revisit"],
] as const;
export function comparePlaceDraft(
  base: PlaceInput,
  draft: PlaceInput,
  latest: PlaceInput,
) {
  const mine = { ...latest };
  const theirs = { ...latest };
  const conflicts: string[] = [];
  for (const [label, ...fields] of fieldGroups) {
    if (fields.every((k) => draft[k] === base[k])) continue;
    const clash =
      fields.some((k) => latest[k] !== base[k]) &&
      fields.some((k) => latest[k] !== draft[k]);
    if (clash) conflicts.push(label);
    for (const k of fields) {
      Object.assign(mine, { [k]: draft[k] });
      if (!clash) Object.assign(theirs, { [k]: draft[k] });
    }
  }
  return { mine, theirs, conflicts };
}

export type Point = { lat: number; lng: number };
export type Viewport = { center: Point; zoom: number };
export type MapTab = "wish" | "visited";
export function mapTab(place: Pick<Place, "visited_on">): MapTab {
  return place.visited_on ? "visited" : "wish";
}
export function splitPlaces(places: Place[]) {
  const rows: Record<MapTab, Place[]> = { wish: [], visited: [] };
  for (const place of places) rows[mapTab(place)].push(place);
  return rows;
}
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
  photos?: boolean;
};
export const emptyFilters: Filters = {
  category: "전체",
  visit: "전체",
  author: "",
  photos: false,
};
// Count matching rows in one map, including places without coordinates.
export function savedPlaceCounts(places: readonly Pick<Place, "category">[]) {
  const counts = new Map<Filters["category"], number>([
    ["전체", places.length],
  ]);
  for (const { category } of places)
    counts.set(category, (counts.get(category) ?? 0) + 1);
  return counts;
}
export function selectPlaceCategory(
  filters: Filters,
  category: Filters["category"],
) {
  return category === "전체" ? emptyFilters : { ...filters, category };
}
// Region labels come only from the address people entered. No reverse geocoding.
export function placeRegion(p: Pick<Place, "address">) {
  const first = p.address.trim().split(/\s+/)[0];
  if (!first) return "주소 미등록";
  return first.replace(/(특별자치시|특별자치도|광역시|특별시)$/, "");
}
export const placeSorts = [
  "최근 저장순",
  "이름순",
  "별점 높은 순",
  "최근 방문순",
  "오래된 방문순",
  "가까운 순",
] as const;
export type PlaceSort = (typeof placeSorts)[number];

export function distanceMetres(p: Place, here?: Point) {
  if (!here || !located(p)) return Infinity;
  const rad = Math.PI / 180;
  const a =
    Math.sin(((p.lat - here.lat) * rad) / 2) ** 2 +
    Math.cos(p.lat * rad) *
      Math.cos(here.lat * rad) *
      Math.sin(((p.lng - here.lng) * rad) / 2) ** 2;
  return 12742000 * Math.asin(Math.sqrt(Math.min(1, a)));
}
export function sortPlaces(
  places: Place[],
  sort: PlaceSort,
  ratings: Map<string, string>,
  here?: Point,
) {
  const recent = (a: Place, b: Place) =>
    Date.parse(b.created_at) - Date.parse(a.created_at);
  return [...places].sort((a, b) => {
    switch (sort) {
      case "이름순":
        return a.name.localeCompare(b.name, "ko") || recent(a, b);
      case "별점 높은 순":
        return (
          Number(ratings.get(b.id) ?? 0) - Number(ratings.get(a.id) ?? 0) ||
          recent(a, b)
        );
      case "오래된 방문순":
        return (
          (a.visited_on ?? "").localeCompare(b.visited_on ?? "") || recent(a, b)
        );
      case "최근 방문순":
        return (
          (b.visited_on ?? "").localeCompare(a.visited_on ?? "") || recent(a, b)
        );
      case "가까운 순":
        return (
          distanceMetres(a, here) - distanceMetres(b, here) || recent(a, b)
        );
      default:
        return recent(a, b);
    }
  });
}
export const normalize = (value: string) =>
  value
    .normalize("NFKC")
    .toLocaleLowerCase("ko-KR")
    .replace(/[\p{Z}\s\p{P}]/gu, "");
export function matchPlace(p: Place, query: string) {
  const text = normalize(
    [
      p.name,
      p.category,
      p.address,
      p.memo,
      p.menu,
      p.address && placeRegion(p),
    ].join(" "),
  );
  return query
    .trim()
    .split(/\s+/)
    .every((word) => text.includes(normalize(word)));
}
export function filterPlaces(
  places: Place[],
  query: string,
  filters: Filters,
  photos?: ReadonlySet<string>,
) {
  return places.filter(
    (p) =>
      (!filters.author || p.author_id === filters.author) &&
      (!filters.photos || photos?.has(p.id)) &&
      (filters.category === "전체" || filters.category === p.category) &&
      (filters.visit === "전체" ||
        (filters.visit === "가고 싶어요"
          ? !p.visited_on
          : filters.visit === "다녀왔어요"
            ? !!p.visited_on
            : p.revisit)) &&
      (!query || matchPlace(p, query)),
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
  if (!pins.length) return { center: { lat: 36, lng: 127.8 }, zoom: 6 };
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
    if (r.rating == null) continue;
    const s = sums.get(r.place_id) ?? { total: 0, count: 0 };
    s.total += r.rating;
    s.count++;
    sums.set(r.place_id, s);
  }
  return new Map(
    [...sums].map(([id, s]) => [id, (s.total / s.count).toFixed(1)]),
  );
}
