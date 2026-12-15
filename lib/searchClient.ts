"use client";

import { useEffect, useRef, useState } from "react";
import { db } from "./db";
import type { SearchResult } from "./localSearch";

export const searchMessages = {
  keys: "지금은 네이버 검색을 사용할 수 없어요. 네이버지도에서 검색하거나 직접 등록해 주세요.",
  quota: "네이버 검색 한도에 도달했어요. 지도에 직접 핀을 찍을 수 있어요.",
  session: "검색하려면 다시 로그인해 주세요.",
  failure: "검색 결과를 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.",
  loading: "네이버에서 찾고 있어요…",
  ready: "검색 결과가 없어요. 지역명과 상호명을 함께 입력해 보세요.",
};
export type SearchStatus = "idle" | keyof typeof searchMessages;

export async function requestPlaces(query: string, signal: AbortSignal) {
  const {
    data: { session },
  } = await db().auth.getSession();
  signal.throwIfAborted();
  if (!session) return "session";
  const response = await fetch("/api/places/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + session.access_token,
    },
    body: JSON.stringify({ query }),
    cache: "no-store",
    signal,
  });
  if (response.status === 503) return "keys";
  if (response.status === 429) return "quota";
  if (response.status === 401 || response.status === 403) return "session";
  if (!response.ok) throw new Error();
  const data = await response.json();
  if (!Array.isArray(data.items)) throw new Error();
  return data.items as SearchResult[];
}

// Both dialogs use the same authenticated endpoint. Only the current search
// survives while the user switches between the result list and the map.
export function usePlaceSearch() {
  const control = useRef<AbortController | null>(null);
  const lastQuery = useRef("");
  const [status, setStatus] = useState<SearchStatus>("idle");
  const [results, setResults] = useState<SearchResult[]>([]);
  useEffect(() => () => control.current?.abort(), []);

  function reset() {
    control.current?.abort();
    control.current = null;
    lastQuery.current = "";
    setStatus("idle");
    setResults([]);
  }

  async function search(value: string) {
    const query = value.trim();
    if (!query || query === lastQuery.current) return;
    control.current?.abort();
    const controller = new AbortController();
    control.current = controller;
    lastQuery.current = query;
    setResults([]);
    setStatus("loading");
    const timeout = window.setTimeout(() => {
      controller.abort();
      control.current = null;
      lastQuery.current = "";
      setStatus("failure");
    }, 12000);
    const stopTimer = () => window.clearTimeout(timeout);
    controller.signal.addEventListener("abort", stopTimer, { once: true });
    try {
      const result = await requestPlaces(query, controller.signal);
      if (controller.signal.aborted) return;
      if (typeof result === "string") return setStatus(result);
      setResults(result);
      setStatus("ready");
    } catch {
      if (!controller.signal.aborted) {
        lastQuery.current = "";
        setStatus("failure");
      }
    } finally {
      stopTimer();
      if (control.current === controller) control.current = null;
    }
  }
  return { status, results, search, reset };
}
