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

function pinFromQuery(params: URLSearchParams, prefix = ""): Pin | null {
  const lat = params.getAll(prefix + "lat");
  const lng = params.getAll(prefix + "lng");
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

function hasRedirect(params: URLSearchParams) {
  for (const key of params.keys()) {
    if (/redirect|callback|^url$|^next$|returnurl|targeturl/i.test(key))
      return true;
  }
  return false;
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
    if (hasRedirect(searchParams)) return null;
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

export type NaverImport = {
  url: string;
  name: string;
  address: string;
  point: Pin | null;
  query: string;
  placeId?: string;
  short?: boolean;
};

// A share may also contain a message. Only import a recognizable share sheet
// title/address pair, never send the whole clipboard (or full address) to search.
const shareTitle = /^\[(?:네이버\s*지도|naver\s*maps?)\]\s*/i;
const region =
  /^(서울|부산|인천|대구|대전|광주|울산|세종|경기|강원|[충전경][남북]|(?:충청|전라|경상)[남북]도|제주)(?:특별자치도|특별자치시|특별시|광역시|시|도)?\s+(?:([가-힣]+[시군구])(?=\s|$))?/;
const forbiddenLabel =
  /[\x00-\x1f\x7f<>\\\u202a-\u202e\u2066-\u2069\ufffd]|:\/\/|naver\.me\/|(?:javascript|data|mailto):/i;

function safeLabel(value: string, limit: number) {
  const text = value.trim();
  return text.length <= limit && !forbiddenLabel.test(text)
    ? text.replace(/\s+/g, " ")
    : "";
}

function shareFields(context: string) {
  const header = shareTitle.test(context);
  const lines = context
    .replace(shareTitle, "")
    .split(/[\r\n]+/)
    .map((line) => line.trim())
    .filter(Boolean);
  const address = safeLabel(lines[1] ?? "", 240);
  const area = region.exec(address);
  if (lines.length > 2 || (!header && !area))
    return { name: "", address: "", area: "" };
  // A dropped pin can have just a street/parcel address instead of a title.
  // Keep it available locally, but don't submit a house number as the query.
  const first = safeLabel(lines[0] ?? "", 240);
  if (region.test(first) && /[로길동리가읍면]\s+(?:산\s*)?\d/.test(first))
    return { name: "", address: first, area: "" };
  return {
    name: safeLabel(lines[0] ?? "", 100),
    address: area ? address : "",
    area: area ? [area[1], area[2]].filter(Boolean).join(" ") : "",
  };
}

// Parse the documented nmap actions as data only. In particular, never open
// pasted schemes or keep appname, route origins, via points or callbacks.
function appShare(raw: string): NaverImport | null {
  const action =
    /^nmap:\/\/(place|navigation|route\/(?:public|walk|car|bicycle)|search|map)\?/i
      .exec(raw)?.[1].toLowerCase();
  if (!action || /\\|%(?![0-9a-f]{2})/i.test(raw)) return null;
  const params = new URL(raw).searchParams;
  if (hasRedirect(params)) return null;
  const label = (key: string, max: number) => {
    const values = params.getAll(key);
    return values.length === 1 ? safeLabel(values[0], max) : "";
  };
  const empty = { url: "", name: "", address: "", point: null, query: "" };
  if (action === "map") return empty; // The center is not a destination.
  if (action === "search") {
    const query = label("query", 80);
    return query ? { ...empty, query } : null;
  }
  const prefix = action === "place" ? "" : "d";
  const point = pinFromQuery(params, prefix);
  return point ? { ...empty, point, name: label(prefix + "name", 100) } : null;
}

function webShare(raw: string): NaverImport | null {
  const url = naverLink(raw);
  if (!url) return null;
  const { hostname, pathname, searchParams } = new URL(url);
  const placeId = hostname === mapHost
    ? /\/place\/(\d+)$/.exec(pathname)?.[1]
    : /^\/[a-z]+\/(\d+)/.exec(pathname)?.[1];
  const search = hostname === mapHost && searchPath.exec(pathname);
  return {
    url,
    name: "",
    address: "",
    point: pinFromQuery(searchParams),
    query: search ? safeLabel(decodeURIComponent(search[2]), 80) : "",
    ...(placeId && { placeId }),
    ...(hostname === "naver.me" && { short: true }),
  };
}

/** Read a single user-provided NAVER share. No requests, redirects or ID lookups. */
export function parseNaverShare(value: string): NaverImport | null {
  if (value.length > 4096) return null;
  try {
    const text = value.trim();
    const raw = /^(?:https|nmap)%3a%2f%2f/i.test(text)
      ? decodeURIComponent(text)
      : text;
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(raw))
      return null;
    if (raw.match(/:\/\//g)?.length !== 1) return null;
    // Native shares use separate lines. Preserve spaces in a decoded /search/
    // path or a place name rather than silently cutting the link short.
    const match = /(?:^|\s)((?:https|nmap):\/\/[^\r\n]+)/i.exec(raw);
    if (!match) return null;
    const link = match[1].trim();
    if (link.length > 2048) return null;
    const result = /^nmap:/i.test(link) ? appShare(link) : webShare(link);
    if (!result) return null;
    // The share sheet ends at its URL. Anything appended afterwards is a
    // private message, not the title/address for an external search.
    const fields = shareFields(raw.slice(0, match.index).trim());
    const name = fields.name || result.name;
    const query = name ? [fields.area, name].filter(Boolean).join(" ") : "";
    return {
      ...result,
      name,
      address: fields.address,
      query: safeLabel(query, 80) || safeLabel(name, 80) || result.query,
    };
  } catch {
    return null;
  }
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
