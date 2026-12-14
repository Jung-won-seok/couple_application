export type LocationTarget = {
  name: string;
  address?: string;
  lat: number | null;
  lng: number | null;
  naver_url?: string;
};

type Pin = { lat: number; lng: number };
type Travel = "transit" | "walk" | "car";
const routes = { transit: "public", walk: "walk", car: "car" } as const;
const mapHost = "map.naver.com";
const placeHosts = new Set([
  "m.place.naver.com",
  "pcmap.place.naver.com",
  "place.naver.com",
]);
const placePath =
  /^\/(restaurant|place|cafe|attraction|accommodation|hotel)\/[0-9]{1,20}(\/(home|menu|photo|feed|information|review(\/(visitor|ugc))?))?$/;
const entryPath = /^\/((p|v5)\/)?(entry\/)?place\/[0-9]{1,20}$/;
const searchPath = /^(\/(?:p\/|v5\/)?search\/)([^/]+)(\/place\/[0-9]{1,20})?$/;

// Nmap's accepted bounds are narrower than the geographic range of saved pins.
export function canNavigate(p: Pick<LocationTarget, "lat" | "lng">): p is Pin {
  return (
    typeof p.lat === "number" &&
    p.lat >= 31.43 &&
    p.lat <= 44.35 &&
    typeof p.lng === "number" &&
    p.lng >= 122.37 &&
    p.lng <= 132
  );
}

function pinFromQuery(params: URLSearchParams): Pin | null {
  const lat = params.getAll("lat");
  const lng = params.getAll("lng");
  if (lat.length !== 1 || lng.length !== 1) return null;
  if (
    ![lat[0], lng[0]].every(
      (v) => v.length <= 20 && /^\d{1,3}(\.\d+)?$/.test(v),
    )
  )
    return null;
  const pin = { lat: Number(lat[0]), lng: Number(lng[0]) };
  return canNavigate(pin) ? pin : null;
}

// URLSearchParams handles unpaired UTF-16 surrogates. Path segments and nmap
// values require %20 for spaces, unlike form encoding.
function encode(value: string) {
  return new URLSearchParams({ q: value })
    .toString()
    .slice(2)
    .replace(/\+/g, "%20")
    .replace(/\*/g, "%2A");
}

/** Never resolve short links, execute pasted schemes or forward arbitrary query parameters. */
export function naverLink(value: string): string | null {
  const raw = value.trim();
  if (raw.length > 2048 || /[\x00-\x1f\x7f\\]/.test(raw)) return null;
  // Inspect the original authority/path before URL collapses credentials,
  // default ports, encoded dot segments or backslashes.
  const parts = /^https:\/\/([a-z0-9.-]+)(\/[^?#]*)/i.exec(raw);
  if (!parts || /\/(?:\.|%2e){1,2}(?:\/|$)/i.test(parts[2])) return null;
  try {
    const url = new URL(raw);
    const { hostname, searchParams } = url;
    const path = url.pathname.replace(/\/$/, "");
    for (const key of searchParams.keys()) {
      if (/redirect|callback|^url$|^next$|returnurl|targeturl/i.test(key))
        return null;
    }
    if (hostname === "naver.me")
      return /^\/[A-Za-z0-9_-]{4,64}$/.test(path) ? url.origin + path : null;
    if (placeHosts.has(hostname))
      return placePath.test(path) ? url.origin + path : null;
    if (hostname !== mapHost) return null;

    const center = searchParams.get("c");
    const viewport =
      center && /^[A-Za-z0-9.,_-]{1,160}$/.test(center) ? center : null;
    const base = url.origin;
    if (path === "/p") return viewport ? base + "/p?c=" + viewport : null;
    const search = searchPath.exec(path);
    if (!entryPath.test(path) && !search) return null;
    let canonical = path;
    if (search) {
      const term = decodeURIComponent(search[2]).trim();
      if (!term || /^\.\.?$/.test(term) || /[\x00-\x1f\x7f\\/]/.test(term))
        return null;
      canonical = search[1] + encode(term) + (search[3] ?? "");
    }
    const pin = (!search || search[3]) && pinFromQuery(searchParams);
    const params: string[] = [];
    if (pin) params.push("lat=" + pin.lat, "lng=" + pin.lng);
    if (viewport) params.push("c=" + viewport);
    const result =
      base + canonical + (params.length ? "?" + params.join("&") : "");
    return result.length <= 2048 ? result : null;
  } catch {
    return null;
  }
}

/** A candidate from a user's explicit lat/lng only. Always ask for confirmation
 * on the map. A place ID, center or short link alone cannot identify a pin. */
export function parsePin(value: string): Pin | null {
  const link = naverLink(value);
  return link ? pinFromQuery(new URL(link).searchParams) : null;
}

function queryFor(place: LocationTarget) {
  return [place.name.trim(), place.address?.trim()].filter(Boolean).join(" ");
}

export function naverSearch(query: string): string {
  const term = query.trim();
  const home = "https://map.naver.com/p";
  return term && !/^\.\.?$/.test(term)
    ? home + "/search/" + encode(term)
    : home;
}

export function naverWeb(place: LocationTarget): string {
  return naverLink(place.naver_url ?? "") ?? naverSearch(queryFor(place));
}

export function naverApp(
  place: LocationTarget,
  origin: string,
  mode?: Travel,
): string {
  // Only the web origin is needed for appname. Never include a private page,
  // query, fragment or return URL from the couple's current screen.
  const caller = new URL(origin);
  if (caller.protocol !== "https:" && caller.protocol !== "http:")
    throw new Error("웹 주소를 확인해 주세요.");
  const suffix = "&appname=" + encode(caller.origin);
  if (!canNavigate(place))
    return "nmap://search?query=" + encode(queryFor(place)) + suffix;
  const name = encode(
    place.name.trim() || place.address?.trim() || "저장한 장소",
  );
  if (mode && Object.hasOwn(routes, mode)) {
    return (
      "nmap://route/" +
      routes[mode] +
      "?dlat=" +
      place.lat +
      "&dlng=" +
      place.lng +
      "&dname=" +
      name +
      suffix
    );
  }
  return (
    "nmap://place?lat=" +
    place.lat +
    "&lng=" +
    place.lng +
    "&name=" +
    name +
    suffix
  );
}
