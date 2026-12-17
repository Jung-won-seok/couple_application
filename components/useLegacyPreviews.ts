"use client";
import { useEffect, useState } from "react";
import { bucket, check, db } from "../lib/db";
import type { Media } from "../lib/model";
import { makeThumbnail } from "../lib/thumbnail";
import { isDrive, isR2, StoragePaused, transferBlob } from "../lib/r2Transfer";
import { mediaCommand } from "../lib/r2Client";
import { signMedia } from "./useSignedUrl";
import { useRoom } from "./room";

// Existing objects stay untouched. A short DB lease prevents two devices
// creating the same preview, and expires if iOS suspends a tab.
async function createPreview(m: Media, signal: AbortSignal) {
  const claim = check(
    await db().rpc("claim_media_thumbnail", { media_id: m.id }),
  );
  if (!claim) return false;
  try {
    signal.throwIfAborted();
    const source = await signMedia(m.path);
    const { blob, width, height, duration } = await makeThumbnail(
      source,
      m.mime,
      signal,
    );
    signal.throwIfAborted();
    let path: string;
    if (isR2(m.path)) {
      const receipt = await transferBlob({
        id: m.id,
        mime: "image/jpeg",
        thumbnail: true,
        legacy: true,
        data: blob,
        command: mediaCommand(m.author_id),
        signal,
      });
      path = receipt.path;
    } else {
      path = [m.couple_id, m.author_id, m.id + ".thumb.jpg"].join("/");
      const uploaded = await bucket().upload(path, blob, {
        upsert: false,
        contentType: "image/jpeg",
      });
      if (
        uploaded.error &&
        !/already exists|duplicate/i.test(uploaded.error.message)
      )
        throw uploaded.error;
    }
    // Even if the browser is backgrounded after the upload, finish registering
    // the deterministic key. Storage cleanup covers a concurrent deletion.
    check(
      await db()
        .from("media")
        .update({ thumbnail_path: path, width, height, duration })
        .eq("author_id", m.author_id)
        .eq("id", m.id)
        .is("thumbnail_path", null)
        .select("id")
        .single(),
    );
    return true;
  } catch (error) {
    await db().rpc("release_media_thumbnail", {
      media_id: m.id,
      claim_id: claim,
    });
    throw error;
  }
}

export function useLegacyPreviews(items: Media[]) {
  const { uid, refresh } = useRoom();
  const [failed, setFailed] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [paused, setPaused] = useState(false);
  const [requested, select] = useState<Set<string>>(new Set());
  const missing = items.filter(
    (m) => m.author_id === uid && !m.thumbnail_path && !isDrive(m.path),
  );
  const [attempt, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let running = false;
    let timer: number;
    const schedule = (delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(next, delay);
    };
    const candidates = items
      .filter(
        (m) =>
          requested.has(m.id) &&
          m.author_id === uid &&
          !isDrive(m.path) &&
          !(paused && isR2(m.path)) &&
          !m.thumbnail_path &&
          !failed.includes(m.id),
      )
      .sort(
        (a, b) =>
          Number(b.mime.startsWith("video/")) -
          Number(a.mime.startsWith("video/")),
      );
    const next = async () => {
      if (
        running ||
        signal.aborted ||
        document.hidden ||
        !navigator.onLine ||
        !candidates.length
      )
        return;
      running = true;
      setBusy(true);
      let updated = false;
      const errors: string[] = [];
      const reserved: Media[] = [];
      // Bound background work on large albums. Flush in groups, then the
      // refreshed metadata naturally supplies the next group.
      for (let i = 0; i < 4 && candidates.length; i++) {
        if (signal.aborted || document.hidden || !navigator.onLine) break;
        const item = candidates.shift()!;
        try {
          if (await createPreview(item, signal)) updated = true;
          else reserved.push(item);
        } catch (error) {
          if (!signal.aborted) errors.push(item.id);
          if (error instanceof StoragePaused && !signal.aborted) {
            setPaused(true);
            break;
          }
        }
      }
      if (signal.aborted) return;
      const more = candidates.length > 0;
      candidates.push(...reserved);
      running = false;
      setBusy(false);
      if (errors.length)
        setFailed((prev) => [...new Set([...prev, ...errors])]);
      if (updated) await refresh();
      // A second device may have a 120s lease. Polling will normally bring
      // its result first. If not, retry after expiry without a tight loop.
      if (!signal.aborted && candidates.length && !errors.length)
        schedule(more ? 800 : 121_000);
    };
    setBusy(false);
    schedule(550);
    document.addEventListener("visibilitychange", next);
    window.addEventListener("online", next);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", next);
      window.removeEventListener("online", next);
    };
  }, [items, uid, refresh, attempt, requested, failed, paused]);
  return {
    busy,
    remaining: missing.filter((m) => !requested.has(m.id)).length,
    generate: () => select(new Set(missing.slice(0, 4).map((m) => m.id))),
    failed: items.filter((m) => !m.thumbnail_path && failed.includes(m.id))
      .length,
    retry: () => {
      setPaused(false);
      setFailed([]);
      retry((n) => n + 1);
    },
  };
}
