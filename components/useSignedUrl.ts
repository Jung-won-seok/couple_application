"use client";
import { useEffect, useState } from "react";
import { bucket, check } from "../lib/db";
import { mediaCommand } from "../lib/r2Client";
import { isR2 } from "../lib/r2Transfer";

// Memory only. Sign only on demand, share in-flight requests across surfaces,
// and drop all entries at the auth boundary.
const cache = new Map<string, { expires: number; request: Promise<string> }>();
const positions = new Map<string, number>();
export function playbackPosition(path: string, seconds?: number) {
  if (seconds !== undefined && cache.has(path)) {
    if (!positions.has(path) && positions.size >= 100)
      positions.delete(positions.keys().next().value!);
    if (seconds > 0 && Number.isFinite(seconds)) positions.set(path, seconds);
    else positions.delete(path);
  }
  return positions.get(path) ?? 0;
}
export function clearMediaCache(paths?: (string | null)[]) {
  if (!paths) {
    cache.clear();
    positions.clear();
  } else
    paths.forEach((path) => {
      if (path) {
        cache.delete(path);
        cache.delete("download:" + path);
        positions.delete(path);
      }
    });
}
export function signMedia(path: string, download = false) {
  const key = download ? "download:" + path : path;
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.request;
  const request: Promise<string> = (
    isR2(path)
      ? mediaCommand()<{ url: string; expires: number }>({
          action: "read",
          path,
          download,
        }).then(({ url, expires }) => {
          if (!url || !Number.isFinite(expires) || expires <= Date.now())
            throw new Error("파일을 불러오지 못했어요.");
          const current = cache.get(key);
          if (current?.request === request) current.expires = expires - 30_000;
          return url;
        })
      : bucket()
          .createSignedUrl(path, 3600, { download })
          .then((result) => {
            const data = check(result);
            if (!data?.signedUrl) throw new Error("파일을 불러오지 못했어요.");
            return data.signedUrl;
          })
  ).catch((error: unknown) => {
    if (cache.get(key)?.request === request) cache.delete(key);
    throw error;
  });
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(key, {
    expires: Date.now() + (isR2(path) ? 540_000 : 3_300_000),
    request,
  });
  return request;
}

export function useSignedUrl(path: string | null, download = false) {
  const key = download ? "download:" + path : path;
  const [value, setValue] = useState<{ key: string; url: string | null }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!path || !key) return;
    let active = true;
    let timer: number | undefined;
    const update = () => {
      if (!active) return;
      window.clearTimeout(timer);
      const signing = signMedia(path, download);
      signing
        .then((url) => {
          if (!active) return;
          const expires = cache.get(key)?.expires;
          setValue({ key, url });
          timer = window.setTimeout(
            () => {
              if (!document.hidden) update();
            },
            Math.max(
              5000,
              (expires ?? Date.now() + 540_000) - Date.now() + 500,
            ),
          );
        })
        .catch(() => {
          if (active) setValue({ key, url: null });
        });
    };
    const resume = () => {
      if (!document.hidden && (cache.get(key)?.expires ?? 0) <= Date.now())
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
  }, [key, path, download, attempt]);
  return {
    url: value?.key === key ? value.url : null,
    failed: value?.key === key && value.url === null,
    retry: () => {
      if (key) cache.delete(key);
      setValue(undefined);
      retry((n) => n + 1);
    },
  };
}
