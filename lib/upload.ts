const extensions: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  heic: "image/heic",
  heif: "image/heif",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  mov: "video/quicktime",
  mp4: "video/mp4",
  webm: "video/webm",
  m4v: "video/x-m4v",
};

export function mediaType(file: File) {
  if (!file.size) throw new Error("비어 있는 파일은 올릴 수 없어요.");
  if (file.size > 50 * 1024 * 1024)
    throw new Error(
      "50MB를 초과했어요. 영상을 줄이거나 작은 파일을 선택해 주세요.",
    );
  const ext = file.name.split(".").pop()?.toLowerCase() || "";
  const type = file.type.toLowerCase().split(";")[0];
  const mime =
    !type || type === "application/octet-stream"
      ? extensions[ext]
      : type === "image/jpg"
        ? "image/jpeg"
        : type === "video/mov"
          ? "video/quicktime"
          : type;
  const extension = Object.keys(extensions).find(
    (key) => extensions[key] === mime,
  );
  if (!extension)
    throw new Error("지원하지 않는 파일이에요. JPG나 MP4로 변환해 주세요.");
  return { mime, extension };
}

export function fileKey(file: File) {
  return JSON.stringify([file.name, file.size, file.lastModified, file.type]);
}

export type Preview = {
  blob: Blob;
  width: number;
  height: number;
  duration: number | null;
};

export type UploadItem = {
  id: string;
  file: File;
  mime: string;
  path: string;
};

type UploadDetails = {
  day: string;
  caption: string;
  favorite: boolean;
  fourcut: boolean;
  plan_id: string | null;
  couple_id: string;
};

type MediaInsert = UploadDetails & {
  id: string;
  mime: string;
  path: string;
  file_size: number;
  thumbnail_path: string | null;
  width: number | null;
  height: number | null;
  duration: number | null;
};

export type Transport = {
  put: (
    path: string,
    body: Blob,
    mime: string,
    signal: AbortSignal,
    progress?: (percent: number) => void,
  ) => Promise<void>;
  register: (record: MediaInsert) => Promise<void>;
};

export async function publishMedia(
  item: UploadItem,
  preview: Preview | undefined,
  details: UploadDetails,
  transport: Transport,
  signal: AbortSignal,
  report: (message: string) => void,
) {
  const { id, file, mime, path } = item;
  signal.throwIfAborted();
  report("원본 전송 중");
  await transport.put(path, file, mime, signal, (percent) =>
    report("원본 전송 " + percent + "%"),
  );
  signal.throwIfAborted();
  const poster = path.replace(/\.[a-z0-9]+$/, ".thumb.jpg");
  if (preview) {
    report("미리보기 저장 중");
    await transport.put(poster, preview.blob, "image/jpeg", signal);
    signal.throwIfAborted();
  }
  // Once the insert starts we must resolve its outcome even if the user
  // cancels the rest of the queue. The same UUID is retained on every retry.
  report("앨범에 등록 중");
  await transport.register({
    ...details,
    id,
    mime,
    path,
    file_size: file.size,
    thumbnail_path: preview ? poster : null,
    width: preview?.width ?? null,
    height: preview?.height ?? null,
    duration: preview?.duration ?? null,
  });
}

export async function runQueue<T>(
  tasks: readonly T[],
  signal: AbortSignal,
  send: (item: T) => Promise<void>,
  failed: (item: T, error: unknown) => void,
) {
  const completed = new Set<T>();
  for (const item of tasks) {
    if (signal.aborted) break;
    try {
      await send(item);
      completed.add(item);
    } catch (error) {
      if (!signal.aborted) failed(item, error);
    }
  }
  return completed;
}
