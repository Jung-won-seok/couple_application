// Only transient responses are formatted here. No place database types or writes.
export type SearchResult = {
  title: string;
  category: string;
  address: string;
  roadAddress: string;
  link: string;
  description: string;
  lat: number | null;
  lng: number | null;
};
export function searchRequest(query: string) {
  const url = new URL("https://naverapihub.apigw.ntruss.com/search/v1/local");
  url.search = new URLSearchParams({
    query,
    display: "5",
    start: "1",
    sort: "random",
    format: "json",
  }).toString();
  return url;
}
function coordinate(raw: unknown, limit: number) {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  if (!/^-?\d+(?:\.\d+)?$/.test(String(raw))) return null;
  const value = Number(raw);
  const degrees = Math.abs(value) > limit ? value / 1e7 : value;
  return Math.abs(degrees) <= limit && Math.abs(degrees) > 1 ? degrees : null;
}
export function readSearchResults(data: unknown): SearchResult[] {
  if (
    !data ||
    typeof data !== "object" ||
    !("items" in data) ||
    !Array.isArray(data.items)
  )
    throw new Error("invalid response");
  const clean = (s: unknown) =>
    typeof s === "string"
      ? s
          .replace(/<\/?b>/gi, "")
          .replaceAll("&quot;", '"')
          .replaceAll("&lt;", "<")
          .replaceAll("&gt;", ">")
          .replaceAll("&amp;", "&")
      : "";
  return data.items.map((item) => {
    const lat = coordinate(item.mapy, 90),
      lng = coordinate(item.mapx, 180);
    let link = "";
    if (typeof item.link === "string" && /^https?:\/\//i.test(item.link)) {
      try {
        const url = new URL(item.link);
        if (!url.username && !url.password) link = url.href;
      } catch {}
    }
    return {
      title: clean(item.title),
      category: clean(item.category),
      address: clean(item.address),
      roadAddress: clean(item.roadAddress),
      description: clean(item.description),
      link,
      lat,
      lng,
    };
  });
}
