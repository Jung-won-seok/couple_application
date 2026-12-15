// NAVER returns WGS84 x (longitude), y (latitude). Keep these transient
// reference pins separate from the point chosen on the map.
type Address = {
  roadAddress?: string;
  jibunAddress?: string;
  x?: string | number;
  y?: string | number;
  addressElements?: { types: string[]; longName: string }[];
};
type Response = {
  v2?: { meta?: { totalCount: number }; addresses?: Address[] };
  error?: { errorCode?: string; status?: number };
};
export type Geocoder = {
  Status: { OK: number };
  geocode(
    options: { query: string; count: number },
    callback: (status: number, response?: Response) => void,
  ): void;
};

export type HomeCandidate = {
  source: "address" | "building";
  title: string;
  address: string;
  roadAddress: string;
  lat: number;
  lng: number;
  link?: string;
  partial?: boolean;
};

export const unavailable =
  "네이버 주소 검색에 연결하지 못했어요. 연결을 확인하고 다시 시도해 주세요.";

function failure(status: number, code?: string) {
  if (status === 401 || status === 403 || code === "200" || code === "210")
    return "주소 검색 인증을 확인해 주세요. 지도에서 직접 지정할 수도 있어요.";
  if (status === 429 || ["400", "410", "420"].includes(code ?? ""))
    return "주소 검색 한도나 서비스 설정을 확인해 주세요. 지도에서 직접 지정할 수도 있어요.";
  // The SDK may report a generic ERROR for several HTTP statuses.
  return "네이버 주소 검색에 실패했어요. 네트워크 연결과 주소 검색 권한·한도를 확인하거나 지도에서 직접 지정해 주세요.";
}

function simplified(s: string) {
  return s
    .replace(/\([^()]*\)/g, "")
    .trim()
    .replace(/\s+/g, " ")
    .replace(/(산|지하)\s+(?=\d)/g, "$1")
    .replace(
      /^(서울|대전|대구|인천|부산|울산|광주|세종)(?:특별자치시|특별시|광역시)/,
      "$1",
    )
    .replace(/^(강원|제주|경기)(?:특별자치도|도)/, "$1")
    .replace(/^([경충전])[상청라]([남북])도/, "$1$2")
    .replace(/^전북특별자치도/, "전북");
}

function degrees(n: Address["x"]) {
  return /^\d+(?:\.\d+)?$/.test(String(n)) ? Number(n) : NaN;
}

export function candidates(
  query: string,
  response?: Response,
): HomeCandidate[] {
  const rows = response?.v2?.addresses;
  if (!Array.isArray(rows)) throw new Error(unavailable);
  const search = simplified(query);
  const ambiguous =
    (response?.v2?.meta?.totalCount ?? rows.length) > 1 || rows.length > 1;
  return rows.flatMap((row): HomeCandidate[] => {
    const lat = degrees(row?.y),
      lng = degrees(row?.x);
    const address = row?.jibunAddress?.trim() ?? "";
    const roadAddress = row?.roadAddress?.trim() ?? "";
    if (
      !(lat >= 32 && lat <= 44 && lng >= 124 && lng <= 132) ||
      (!address && !roadAddress)
    )
      return [];
    const building = row.addressElements?.find((e) =>
      e.types.includes("BUILDING_NAME"),
    );
    return [
      {
        source: "address",
        title: building?.longName || roadAddress || address,
        address,
        roadAddress,
        lat,
        lng,
        partial:
          ambiguous ||
          ![roadAddress, address].some((a) =>
            (" " + simplified(a)).endsWith(" " + search),
          ),
      },
    ];
  });
}

// The JS SDK does not expose an abortable request. Detach the UI and
// discard the callback on cancellation, timeout or a second completion.
export function geocodeHome(api: Geocoder, query: string, signal: AbortSignal) {
  return new Promise<HomeCandidate[]>((resolve, reject) => {
    let done = false;
    const timeout = setTimeout(() => finish(undefined, unavailable), 10000);
    const abort = () => finish(undefined, unavailable);
    function finish(items?: HomeCandidate[], message?: string) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      if (items) resolve(items);
      else reject(new Error(message || unavailable));
    }
    if (signal.aborted) return abort();
    signal.addEventListener("abort", abort, { once: true });
    try {
      api.geocode({ query, count: 10 }, (status, response) => {
        if (done) return;
        try {
          if (status !== api.Status.OK || response?.error)
            return finish(
              undefined,
              failure(
                response?.error?.status ?? status,
                response?.error?.errorCode,
              ),
            );
          finish(candidates(query, response));
        } catch {
          finish();
        }
      });
    } catch {
      finish();
    }
  });
}
