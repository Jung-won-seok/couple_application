"use client";

import { loadSDK } from "./mapNaver";
import { requestPlaces, searchMessages } from "./searchClient";
import { geocodeHome, unavailable, type HomeCandidate } from "./homeGeocode";
export type { HomeCandidate } from "./homeGeocode";

export async function lookupHome(
  kind: "address" | "building",
  query: string,
  signal: AbortSignal,
): Promise<HomeCandidate[]> {
  if (signal.aborted || !navigator.onLine) throw new Error(unavailable);
  if (kind === "address") {
    const key = process.env.NEXT_PUBLIC_NAVER_MAP_KEY_ID?.trim();
    const sdk = key ? await loadSDK(key).catch(() => null) : null;
    if (!sdk?.Service?.geocode)
      throw new Error(
        "네이버 지도 주소 검색을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.",
      );
    return geocodeHome(sdk.Service, query, signal);
  }
  const result = await requestPlaces(
    query,
    AbortSignal.any([signal, AbortSignal.timeout(12000)]),
  ).catch(() => "failure" as const);
  if (typeof result === "string") throw new Error(searchMessages[result]);
  return result.flatMap(
    ({ title, address, roadAddress, link, lat, lng }): HomeCandidate[] =>
      lat !== null &&
      lng !== null &&
      lat >= 32 &&
      lat <= 44 &&
      lng >= 124 &&
      lng <= 132
        ? [
            {
              source: "building",
              title,
              address,
              roadAddress,
              link,
              lat,
              lng,
              partial: result.length > 1,
            },
          ]
        : [],
  );
}
