// Only small control requests use the application bearer token. PUTs use
// the exact URL and headers returned by the authenticated quota relay.
export type MediaCommand = <T>(
  body: Record<string, unknown>,
  signal?: AbortSignal,
) => Promise<T>;

export const isR2 = (path: string) => path.split("/")[2] === "r2";
export const isDrive = (path: string) => path.split("/")[2] === "drive";
type SignedPut = { url: string; headers: Record<string, string> };
type Part = { part: number; etag: string };
type Receipt = { id: string; path: string; thumbnail_path?: string | null };
type Session = Receipt &
  Partial<SignedPut> & {
    partSize: number;
    uploadId?: string;
    parts?: Part[];
    done: boolean;
  };

export class StoragePaused extends Error {
  readonly limited: boolean;
  readonly limit?: {
    reason?: string;
    projected?: number;
    blocked?: boolean;
    description: string;
  };
  constructor(
    message: string,
    limited = false,
    limit?: StoragePaused["limit"],
  ) {
    super(message);
    this.limited = limited;
    this.limit = limit;
  }
}
export class ReadPaused extends StoragePaused {}

type Failure = {
  error?: string;
  reason?: string;
  projected?: number;
  blocked?: boolean;
};
export function mediaError(status: number, issue?: Failure | null) {
  if (status === 409 && issue?.error === "original")
    return new StoragePaused(
      "Drive 원본이 없거나 변경됐어요. 원석이 휴지통이나 이전 버전에서 원본을 복구한 뒤 다시 시도해 주세요.",
    );
  if (issue?.error === "reconnect")
    return new StoragePaused(
      "원본 저장소를 다시 연결해 주세요. 원석이 설정에서 확인할 수 있어요.",
    );
  if (issue?.error === "consent")
    return new StoragePaused("원본 보관에 동의한 뒤 다시 시도해 주세요.");
  if (issue?.reason === "preview-paused")
    return new StoragePaused("사용량이 높아 미리보기 생성을 잠시 멈췄어요.");
  if (
    issue?.error === "quota" ||
    status === 507 ||
    status === 429 ||
    issue?.reason === "unknown"
  ) {
    const reason = issue?.reason;
    const projected = issue?.projected;
    const message =
      reason === "storage"
        ? issue?.blocked
          ? "저장 공간의 90%에 도달했어요. 예약 포함 7GB 이하가 되면 새 업로드가 재개돼요."
          : issue?.blocked === false || projected
            ? "이 파일을 올리면 90% 이상이 돼요. 더 작은 파일을 골라 주세요."
            : "저장 한도로 새 업로드를 잠시 멈췄어요."
        : reason === "monthly"
          ? "월 누적 한도에 걸렸어요. 다음 청구 기간이나 집계 정정 후 다시 시도해 주세요."
          : reason === "forecast"
            ? "월말 예상 사용량이 높아요. 다시 계산한 뒤 확인해 주세요."
            : reason === "a"
              ? "쓰기 요청이 90%에 닿았어요. 다음 청구 기간에 다시 시도해 주세요."
              : reason === "b"
                ? "읽기 요청이 90%에 닿았어요. 다음 청구 기간에 다시 시도해 주세요."
                : reason === "unknown"
                  ? "사용량을 확인할 수 없어요. 집계가 복구되면 다시 시도해 주세요."
                  : "사용 한도에 따라 일시 중지했어요. 잠시 후 다시 시도해 주세요.";
    const unit =
      reason === "a" || reason === "b"
        ? "건"
        : reason === "storage"
          ? "GB"
          : "GB·월";
    const value =
      typeof projected === "number" &&
      Number.isFinite(projected) &&
      projected > 0
        ? " 예상 " +
          (unit === "건"
            ? projected
            : (projected / 1e9).toFixed(9).replace(/\.?0+$/, "")) +
          unit
        : "";
    return reason === "b" || reason === "unknown"
      ? new ReadPaused(message + value, true, {
          reason,
          projected,
          blocked: issue?.blocked,
          description: message,
        })
      : new StoragePaused(message + value, true, {
          reason,
          projected,
          blocked: issue?.blocked,
          description: message,
        });
  }
  if (status === 401 || status === 403)
    return new Error("저장 권한을 확인할 수 없어요. 다시 로그인해 주세요.");
  if (status === 413)
    return new Error("업로드 한도를 초과했어요. 더 작은 파일을 선택해 주세요.");
  if (status === 415)
    return new Error("지원하지 않는 파일이에요. JPG나 MP4로 변환해 주세요.");
  if (status === 503) return new StoragePaused("저장소 설정을 확인해 주세요.");
  if (!status || status >= 500)
    return new Error(
      "연결이 불안정해요. 네트워크를 확인하고 다시 시도해 주세요.",
    );
  return new Error(
    "파일을 저장하지 못했어요. 형식과 저장 공간을 확인해 주세요.",
  );
}

function directPut(
  { url, headers }: SignedPut,
  data: Blob,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) {
  signal.throwIfAborted();
  return new Promise<{ status: number; etag: string | null; issue?: Failure }>(
    (resolve, reject) => {
      const request = new XMLHttpRequest();
      const abort = () => request.abort();
      request.open("PUT", url);
      for (const [key, value] of Object.entries(headers))
        request.setRequestHeader(key, value);
      request.timeout = 10 * 60_000;
      request.upload.onprogress = ({ loaded }) => progress(loaded);
      request.onload = () => {
        let issue: Failure | undefined;
        if (request.status >= 400) {
          try {
            issue = JSON.parse(request.responseText);
          } catch {}
        }
        resolve({
          status: request.status,
          etag: request.getResponseHeader("ETag"),
          issue,
        });
      };
      request.onerror = request.ontimeout = () =>
        resolve({ status: 0, etag: null });
      request.onabort = () => reject(signal.reason);
      request.onloadend = () => signal.removeEventListener("abort", abort);
      signal.addEventListener("abort", abort, { once: true });
      request.send(data);
    },
  );
}

// Safari can suspend the page between parts. Pause on disconnection while
// retaining the File in the active form and resume with fresh credentials.
export async function waitForNetwork(signal: AbortSignal) {
  signal.throwIfAborted();
  if (typeof window === "undefined" || navigator.onLine) return;
  await new Promise<void>((resolve, reject) => {
    const end = () => {
      window.removeEventListener("online", end);
      signal.removeEventListener("abort", end);
      if (signal.aborted) reject(signal.reason);
      else resolve();
    };
    window.addEventListener("online", end);
    signal.addEventListener("abort", end, { once: true });
    if (navigator.onLine) end();
  });
}

export async function transferBlob({
  id,
  mime,
  originalMime,
  data,
  thumbnail,
  legacy = false,
  uploadId,
  remember,
  signal,
  command,
  progress,
  put = directPut,
  provider = "r2",
}: {
  id: string;
  mime: string;
  originalMime?: string;
  data: Blob;
  thumbnail: boolean;
  legacy?: boolean;
  uploadId?: string;
  remember?: (uploadId: string) => void;
  signal: AbortSignal;
  command: MediaCommand;
  progress?: (percent: number, bytes?: number) => void;
  put?: typeof directPut;
  provider?: "r2" | "drive";
}): Promise<Receipt> {
  const size = data.size;
  const base = { id, mime, originalMime, size, thumbnail, legacy };
  let last = -1;
  const report = (bytes: number) => {
    const value = Math.min(100, Math.floor((bytes * 100) / size));
    if (value > last) progress?.(value, Math.min(size, bytes));
    last = Math.max(last, value);
  };
  await waitForNetwork(signal);
  const session = await command<Session>(
    { action: "start", ...base, uploadId },
    signal,
  );
  const parts: Part[] = [];
  const remoteId = session.uploadId;
  if (remoteId) remember?.(remoteId);
  if (!session.done && session.partSize > 0) {
    if (!remoteId || !Number.isSafeInteger(session.partSize))
      throw mediaError(409);
    const received = new Map(session.parts?.map((p) => [p.part, p.etag]));
    for (
      let offset = 0, part = 1;
      offset < size;
      offset += session.partSize, part++
    ) {
      signal.throwIfAborted();
      const end = Math.min(offset + session.partSize, size);
      let etag = received.get(part);
      // A retry requests a new signed URL for this part only. A fresh call
      // to start with the same uploadId lists parts already accepted by R2.
      for (let attempt = 0; !etag && attempt < 3; attempt++) {
        await waitForNetwork(signal);
        const signed = await command<SignedPut>(
          {
            action: "part",
            id,
            mime,
            size,
            uploadId: remoteId,
            part,
          },
          signal,
        );
        const answer = await put(
          signed,
          data.slice(offset, end, mime),
          signal,
          (bytes) => report(offset + bytes),
        );
        if (answer.status >= 200 && answer.status < 300) {
          if (!answer.etag) throw mediaError(503);
          etag = answer.etag;
        } else if (
          attempt === 2 ||
          [429, 503, 507].includes(answer.status) ||
          (answer.status &&
            answer.status < 500 &&
            ![403, 408].includes(answer.status))
        ) {
          throw mediaError(answer.status, answer.issue);
        }
      }
      if (!etag) throw mediaError(409);
      parts.push({ part, etag });
      report(end);
    }
  } else if (!session.done) {
    if (!session.url || !session.headers) throw mediaError(409);
    const answer = await put(
      { url: session.url, headers: session.headers },
      data.slice(0, size, mime),
      signal,
      report,
    );
    // A conditional PUT may have succeeded before its response was lost.
    // Only the server's finish verification can accept the existing object.
    if (answer.status !== 412 && !(answer.status >= 200 && answer.status < 300))
      throw mediaError(answer.status, answer.issue);
  }
  report(size);
  await waitForNetwork(signal);
  const receipt = await command<Receipt>(
    {
      action: "finish",
      ...base,
      ...(remoteId && parts.length ? { uploadId: remoteId, parts } : {}),
    },
    signal,
  );
  if (
    !receipt.id ||
    !receipt.path ||
    (provider === "drive" ? !isDrive(receipt.path) : !isR2(receipt.path)) ||
    receipt.path !== session.path ||
    receipt.id !== session.id
  )
    throw mediaError(409);
  report(size);
  return receipt;
}
