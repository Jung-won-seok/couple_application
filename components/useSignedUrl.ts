"use client";
import { useEffect, useState } from "react";
import { bucket, check } from "../lib/db";

// Memory only. Sign only on demand, share in-flight requests across surfaces,
// and drop all entries at the auth boundary.
const cache = new Map<string, { expires: number; request: Promise<string> }>();
export function clearMediaCache(paths?: (string | null)[]) {
  if (!paths) cache.clear();
  else
    paths.forEach((path) => {
      if (path) cache.delete(path);
    });
}
export function signMedia(path: string) {
  const hit = cache.get(path);
  if (hit && hit.expires > Date.now()) return hit.request;
  const request = bucket()
    .createSignedUrl(path, 3600)
    .then((result) => {
      const data = check(result);
      if (!data?.signedUrl) throw new Error("파일을 불러오지 못했어요.");
      return data.signedUrl;
    })
    .catch((error) => {
      if (cache.get(path)?.request === request) cache.delete(path);
      throw error;
    });
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(path, { expires: Date.now() + 55 * 60 * 1000, request });
  return request;
}

export function useSignedUrl(path: string | null) {
  const [value, setValue] = useState<{ path: string; url: string | null }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!path) return;
    let active = true;
    let timer: number | undefined;
    const update = () => {
      if (!active) return;
      window.clearTimeout(timer);
      const signing = signMedia(path);
      const expires = cache.get(path)?.expires;
      signing
        .then((url) => {
          if (!active) return;
          setValue({ path, url });
          timer = window.setTimeout(
            () => {
              if (!document.hidden) update();
            },
            Math.max(
              5000,
              (expires ?? Date.now() + 3300000) - Date.now() + 500,
            ),
          );
        })
        .catch(() => {
          if (active) setValue({ path, url: null });
        });
    };
    const resume = () => {
      if (!document.hidden && (cache.get(path)?.expires ?? 0) <= Date.now())
        update();
    };
    update();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      active = false;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [path, attempt]);
  return {
    url: value?.path === path ? value.url : null,
    failed: value?.path === path && value.url === null,
    retry: () => {
      if (path) cache.delete(path);
      setValue(undefined);
      retry((n) => n + 1);
    },
  };
}
