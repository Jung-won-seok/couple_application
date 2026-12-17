import { db } from "./db";
import { retryCleanupLater } from "./mediaActions";
import { driveCommand, mediaCommand } from "./r2Client";
import { isDrive, isR2, mediaError, transferBlob } from "./r2Transfer";
import { driveJob, finishDrive, resumeDrive } from "./driveTransfer";
import type { Transport, UploadItem } from "./upload";

const network = "연결이 불안정해요. 네트워크를 확인하고 다시 시도해 주세요.";
const denied = "저장 권한을 확인할 수 없어요. 다시 로그인해 주세요.";
const throttled = "요청이 많아요. 잠시 후 실패한 파일만 다시 시도해 주세요.";

// Use the same multipart protocol as storage-js. XHR provides both upload
// progress and an abort handle on iOS. No admin token or public bucket.
export function albumTransport(uid: string, placeId?: string): Transport {
  // Scoped to the open upload form. Reuse acknowledged immutable objects
  // when a thumbnail or database write fails and the user retries.
  const uploaded = new Set<string>();
  const originals = new Map<string, string>();
  const receipts = new Map<
    string,
    { id: string; path: string; thumbnail_path?: string | null }
  >();
  return {
    async put(path, body, mime, signal, progress) {
      signal.throwIfAborted();
      if (isDrive(path)) {
        const previous = receipts.get(path);
        if (previous) return previous;
        const local = path.split("/")[3].split(".")[0];
        const id = await resumeDrive(uid, local, mime, body, signal);
        const result = await transferBlob({
          id,
          data: body,
          mime,
          signal,
          progress,
          provider: "drive",
          command: driveCommand(uid),
          thumbnail: false,
        });
        receipts.set(path, result);
        return result;
      }
      if (isR2(path)) {
        const existing = receipts.get(path);
        if (existing) return existing;
        const id = path.split("/").pop()!.split(".")[0];
        const thumbnail = path.endsWith(".thumb.jpg");
        if (!thumbnail) originals.set(id, mime);
        const result = await transferBlob({
          id,
          thumbnail,
          data: body,
          mime,
          signal,
          progress,
          originalMime: thumbnail ? originals.get(id) : undefined,
          uploadId: thumbnail ? undefined : sessions.get(prefix(uid) + id),
          command: mediaCommand(uid),
          remember: (uploadId) => {
            if (thumbnail) return;
            sessions.set(prefix(uid) + id, uploadId);
            startTransfer(uid, { id, mime, path });
          },
        });
        receipts.set(path, result);
        return result;
      }
      if (uploaded.has(path)) return;
      const {
        data: { session },
      } = await db().auth.getSession();
      const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
      const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
      if (!url || !key || session?.user.id !== uid) throw new Error(denied);
      signal.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        const abort = () => xhr.abort();
        xhr.open(
          "POST",
          url.replace(/\/$/, "") + "/storage/v1/object/saitnal-media/" + path,
        );
        xhr.setRequestHeader("Authorization", "Bearer " + session.access_token);
        xhr.setRequestHeader("apikey", key);
        xhr.setRequestHeader("x-upsert", "false");
        xhr.timeout = 10 * 60 * 1000;
        const form = new FormData();
        form.append("cacheControl", "3600");
        form.append(
          "",
          body.slice(0, body.size, mime),
          "asset." + path.split(".").pop(),
        );
        if (progress) {
          let last = -1;
          xhr.upload.onprogress = ({ loaded, total, lengthComputable }) => {
            if (!lengthComputable || !total) return;
            const current = Math.floor((100 * loaded) / total);
            if (current > last) progress(current,Math.min(body.size,Math.floor(body.size*loaded/total)));
              last = Math.max(current,last);
          };
        }
        xhr.onload = () => {
          // A previous attempt can have succeeded despite losing its response.
          // Reuse only this job's random immutable path. Never overwrite it.
          if (
            (xhr.status >= 200 && xhr.status < 300) ||
            ([400, 409].includes(xhr.status) &&
              /already exists|duplicate/i.test(xhr.responseText))
          ) {
            resolve();
          } else if (xhr.status === 429) {
            reject(new Error(throttled));
          } else {
            reject(
              new Error(
                xhr.status === 401 || xhr.status === 403
                  ? denied
                  : xhr.status === 413
                    ? "파일이 너무 커요. 50MB 이하로 줄여 주세요."
                    : xhr.status >= 500
                      ? network
                      : "파일을 저장하지 못했어요. 형식과 저장 공간을 확인해 주세요.",
              ),
            );
          }
        };
        xhr.onerror = xhr.ontimeout = () => reject(new Error(network));
        xhr.onabort = () => reject(new DOMException("전송 취소", "AbortError"));
        xhr.onloadend = () => signal.removeEventListener("abort", abort);
        signal.addEventListener("abort", abort, { once: true });
        xhr.send(form);
      });
      uploaded.add(path);
    },
    async register(row) {
      if (placeId) {
        // Never fall back to a plain media insert. The album row and place
        // link must commit together, including after a lost RPC response.
        const result = await db().rpc("register_place_photo", {
          target_place: placeId,
          item: { ...row, plan_id: null },
        });
        if (!result.error && result.data === true) return;
        if (!result.status || result.status >= 500) throw new Error(network);
        if (result.status === 429) throw new Error(throttled);
        if (result.status === 403) throw new Error(denied);
        throw new Error(
          "사진을 연결하지 못했어요. 장소와 앨범을 확인해 주세요.",
        );
      }
      const result = await db().from("media").insert(row);
      if (!result.error) return;
      if (result.status === 429) throw new Error(throttled);
      if (result.error.code === "23505") {
        const { data } = await db()
          .from("media")
          .select("path,author_id")
          .eq("id", row.id)
          .maybeSingle();
        if (data?.path === row.path && data.author_id === uid) return;
      }
      throw new Error(
        !result.status
          ? network
          : result.status === 403
            ? denied
            : "앨범에 등록하지 못했어요. 연결할 데이트와 날짜를 확인해 주세요.",
      );
    },
  };
}

// Supabase Storage and PostgreSQL do not share a transaction. Remember only
// opaque IDs for interrupted transfers. The server rejects cleanup of live
// media (including an insert whose response never reached the browser).
const prefix = (uid: string) => "saitnal:pending-upload:" + uid + ":";
const sessions = new Map<string, string>();
type Pending = Pick<UploadItem, "id" | "path"> & { mime?: string };
function remember(uid: string, item: Pending, after: number | null) {
  const key = prefix(uid) + item.id;
  if (after === null) sessions.delete(key);
  try {
    if (after === null) localStorage.removeItem(key);
    else
      localStorage.setItem(
        key,
        JSON.stringify({
          path: item.path,
          mime: item.mime,
          uploadId: sessions.get(key),
          after,
        }),
      );
  } catch {
    // A private browsing context may have disabled localStorage.
  }
}

export function startTransfer(uid: string, item: Pending) {
  // Hybrid staging may contain the only original. Never apply the generic
  // 24-hour abandon policy to it. Reselection is coordinated by resumeDrive.
  if (isDrive(item.path)) return;
  // A crashed/closed tab may not run its unmount callback.
  remember(uid, item, Date.now() + 24 * 3600 * 1000);
}

export function finishTransfer(uid: string, item: Pending) {
  if (isDrive(item.path)) return finishDrive(uid, item.id);
  remember(uid, item, null);
}

export async function abandonTransfer(uid: string, item: Pending) {
  if (isDrive(item.path)) {
    const id = driveJob(uid, item.id);
    if (!id) return;
    try {
      const result = await driveCommand(uid)<{ ok: boolean }>({
        action: "abandon",
        id,
        mime: item.mime,
      });
      if (result.ok) finishDrive(uid, item.id);
    } catch {
      // Leave the job available for reselection until verified server-side.
    }
    return;
  }
  remember(uid, item, 0);
  try {
    if (isR2(item.path)) {
      const result = await mediaCommand(uid)<{ ok: boolean }>({
        action: "abandon",
        id: item.id,
        mime: item.mime,
        uploadId: sessions.get(prefix(uid) + item.id),
      });
      if (!result.ok) throw mediaError(409);
      finishTransfer(uid, item);
      return;
    }
    const result = await db().rpc("queue_abandoned_upload", {
      media_id: item.id,
      original_path: item.path,
    });
    if (!result.error) finishTransfer(uid, item);
    else retryCleanupLater(uid);
  } catch {
    retryCleanupLater(uid);
  }
}

export async function retryAbandoned(uid: string) {
  const pending: Pending[] = [];
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix(uid))) continue;
      const id = key.slice(prefix(uid).length);
      const record = JSON.parse(localStorage.getItem(key) || "null");
      if (record?.after <= Date.now() && typeof record.path === "string") {
        if (typeof record.uploadId === "string")
          sessions.set(key, record.uploadId);
        pending.push({ id, path: record.path, mime: record.mime });
      }
    }
  } catch {
    // Storage unavailable.
  }
  for (const item of pending) await abandonTransfer(uid, item);
}
