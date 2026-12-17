"use client";
import { useEffect, useState, useRef, type RefObject } from "react";
import { bucket, check } from "../lib/db";
import { driveCommand, mediaCommand } from "../lib/r2Client";
import {
  isDrive,
  isR2,
  mediaError,
  ReadPaused,
  StoragePaused,
} from "../lib/r2Transfer";

type Kind = "original" | "poster" | "playback";
export type PlaybackStatus =
  | "stored"
  | "preparing"
  | "ready"
  | "evicted"
  | "blocked"
  | "reconnect"
  | "failed";
export type PlaybackInfo = {
  connected: boolean;
  status: PlaybackStatus;
  playback?: boolean;
};
type ReadGrant = Partial<PlaybackInfo> & {
  url?: string;
  expires?: number;
  expiresAt?: number;
};
const cacheKey = (path: string, download: boolean, kind: Kind) =>
  (download
    ? "download:"
    : isDrive(path) && kind !== "original"
      ? kind + ":"
      : "") + path;

async function issueGrant(
  path: string,
  download: boolean,
  kind: Kind,
): Promise<ReadGrant> {
  const id = path.split("/")[3]?.split(".")[0];
  const thumbnail = path.endsWith(".thumb.jpg");
  if (!isDrive(path))
    return mediaCommand()<ReadGrant>({
      action: "read",
      id,
      thumbnail,
      download,
    });
  // Only the public album UUID and intent cross the API boundary. No
  // Drive IDs or actual object paths are sent or received.
  const result = await driveCommand()<ReadGrant>({
    action: "read",
    id,
    kind: thumbnail ? "poster" : kind,
    download,
  });
  if (!result.url) {
    if (result.status === "reconnect" || !result.connected)
      throw mediaError(503, { error: "reconnect" });
    if (result.status === "blocked") throw mediaError(507);
    if (result.status === "preparing")
      throw new Error("영상 준비 중이에요. 잠시 후 다시 확인해 주세요.");
    throw new Error("파일을 불러오지 못했어요.");
  }
  return result;
}

// Memory only. Sign only on demand, share in-flight requests across surfaces,
// and drop all entries at the auth boundary.
const cache = new Map<string, { expires: number; request: Promise<string> }>();
const positions = new Map<string, number>();
// A single refused read pauses the rest of the preview grid. No timers
// retry a blocked operation. A manual retry after recovery can clear it.
const recoveredEvent = "saitnal:r2-read-recovered";
const pauseEvent = "saitnal:r2-read-paused";
let pause: { reason: StoragePaused } | undefined;
export function useReadPause() {
  const [reason, setReason] = useState("");
  useEffect(() => {
    const update = () => setReason(pause?.reason.message ?? "");
    update();
    window.addEventListener(pauseEvent, update);
    return () => window.removeEventListener(pauseEvent, update);
  }, []);
  return reason;
}
function setPause(value?: StoragePaused) {
  if (pause?.reason.message === value?.message) return;
  pause = value && { reason: value };
  window.dispatchEvent(new Event(pauseEvent));
}
export function playbackPosition(path: string, seconds?: number) {
  if (
    seconds !== undefined &&
    (cache.has(path) || cache.has("playback:" + path))
  ) {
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
    setPause();
  } else
    paths.forEach((path) => {
      if (path) {
        cache.delete(path);
        cache.delete("download:" + path);
        cache.delete("playback:" + path);
        cache.delete("poster:" + path);
        positions.delete(path);
      }
    });
}
export function signMedia(
  path: string,
  download = false,
  kind: Kind = "original",
  manual = false,
) {
  const key = cacheKey(path, download, kind);
  const metered =
    isR2(path) ||
    (isDrive(path) && (kind !== "original" || path.endsWith(".thumb.jpg")));
  if (metered && pause && !manual) return Promise.reject<string>(pause.reason);
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.request;
  const request: Promise<string> = (
    isR2(path) || isDrive(path)
      ? issueGrant(path, download, kind).then(({ url, expires, expiresAt }) => {
          expires = expiresAt ?? expires ?? 0;
          if (!url || !Number.isFinite(expires) || expires <= Date.now())
            throw new Error("파일을 불러오지 못했어요.");
          if (
            metered &&
            manual &&
            pause &&
            cache.get(key)?.request === request
          ) {
            setPause();
            window.dispatchEvent(new Event(recoveredEvent));
          }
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
    if (
      metered &&
      error instanceof ReadPaused &&
      cache.get(key)?.request === request
    )
      setPause(error);
    if (cache.get(key)?.request === request) cache.delete(key);
    throw error;
  });
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  cache.set(key, {
    expires: Date.now() + (isR2(path) || isDrive(path) ? 540_000 : 3_300_000),
    request,
  });
  return request;
}

export function useSignedUrl(
  path: string | null,
  download = false,
  kind: Kind = "original",
  tile?: RefObject<HTMLElement | null>,
) {
  const manual = useRef(false);
  const key = path && cacheKey(path, download, kind);
  const [value, setValue] = useState<{
    key: string;
    url: string | null;
    error?: string;
  }>();
  const [attempt, retry] = useState(0);
  useEffect(() => {
    if (!path || !key) return;
    let active = true;
    let suspended = false;
    let timer: number | undefined;
    const update = () => {
      if (!active || suspended) return;
      window.clearTimeout(timer);
      const signing = signMedia(path, download, kind, manual.current);
      manual.current = false;
      signing
        .then((url) => {
          if (!active) return;
          const expires = cache.get(key)?.expires;
          setValue({ key, url });
          // A displayed still needs no further grants or R2 requests.
          if (!download && (kind === "poster" || path.endsWith(".thumb.jpg")))
            return;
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
        .catch((error) => {
          suspended = error instanceof StoragePaused;
          if (active)
            setValue({
              key,
              url: null,
              error: error instanceof Error ? error.message : undefined,
            });
        });
    };
    const resume = () => {
      if (!document.hidden && (cache.get(key)?.expires ?? 0) <= Date.now())
        update();
    };
    const recovered = () => {
      const rect = tile?.current?.getBoundingClientRect();
      if (
        !suspended ||
        document.hidden ||
        !rect ||
        rect.bottom <= 0 ||
        rect.top >= innerHeight ||
        !rect.width
      )
        return;
      suspended = false;
      update();
    };
    if (tile) window.addEventListener(recoveredEvent, recovered);
    update();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      active = false;
      window.removeEventListener(recoveredEvent, recovered);
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, [key, path, download, kind, attempt, tile]);
  return {
    url: value?.key === key ? value.url : null,
    failed: value?.key === key && value.url === null,
    error: value?.key === key ? value.error : undefined,
    retry: () => {
      manual.current = !tile;
      if (key) cache.delete(key);
      setValue(undefined);
      retry((n) => n + 1);
    },
  };
}
