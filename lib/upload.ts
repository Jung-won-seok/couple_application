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

export type MediaProvider = "supabase" | "r2";

// This switch only selects the destination of NEW album items. Existing items
// always use their own stored key, even after the switch is turned off.
export function albumProvider(): MediaProvider {
  return process.env.NEXT_PUBLIC_SAITNAL_STORAGE === "r2" ? "r2" : "supabase";
}

export function mediaLimit(mime: string, provider: MediaProvider) {
  const video = mime.startsWith("video/");
  const max = video ? 1024 : 50;
  const configured = Number(
    video
      ? process.env.NEXT_PUBLIC_SAITNAL_R2_VIDEO_MIB
      : process.env.NEXT_PUBLIC_SAITNAL_R2_IMAGE_MIB,
  );
  const mib =
    Number.isInteger(configured) && configured > 0
      ? Math.min(configured, max)
      : max;
  return (provider === "r2" ? mib : 50) * 1024 * 1024;
}

export function mediaType(file: File, provider: MediaProvider = "supabase") {
  if (!file.size) throw new Error("비어 있는 파일은 올릴 수 없어요.");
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
  if (file.size > mediaLimit(mime, provider))
    throw new Error(
      provider === "r2"
        ? "업로드 한도를 초과했어요. 더 작은 파일을 선택해 주세요."
        : "50MB를 초과했어요. 영상을 줄이거나 작은 파일을 선택해 주세요.",
    );
  return { mime, extension };
}

export function fileKey(file: File, mime = file.type) {
  return JSON.stringify([file.name, file.size, file.lastModified, mime]);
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

export type ExcludedFile = { name: string; reason: string };

export function selectUploads(
  files: readonly File[],
  selected: readonly UploadItem[],
  cid: string,
  uid: string,
  destination: "album" | "place" = "album",
  provider: MediaProvider = "supabase",
) {
  const seen = new Set(selected.map((item) => fileKey(item.file, item.mime)));
  const accepted: UploadItem[] = [];
  const excluded: ExcludedFile[] = [];
  for (const file of files) {
    try {
      const { mime, extension } = mediaType(file, provider);
      // A browser's accept filter can be overridden by the file picker.
      if (destination === "place" && !mime.startsWith("image/"))
        throw new Error("장소에는 사진만 추가할 수 있어요.");
      const key = fileKey(file, mime);
      if (seen.has(key)) throw new Error("이미 선택한 파일이에요.");
      const id = crypto.randomUUID();
      // R2 path here is only a local job reference. The server allocates the
      // immutable object key and final media ID returned by put().
      const path = [
        cid,
        uid,
        ...(provider === "r2" ? ["r2"] : []),
        id + "." + extension,
      ].join("/");
      accepted.push({ file, mime, id, path });
      seen.add(key);
    } catch (error) {
      excluded.push({
        name: file.name,
        reason:
          error instanceof Error ? error.message : "파일을 확인해 주세요.",
      });
    }
  }
  return { accepted, excluded };
}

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
  ) => Promise<{ id: string; path: string } | void>;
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
  const original = await transport.put(path, file, mime, signal, (percent) =>
    report("원본 전송 " + percent + "%"),
  );
  signal.throwIfAborted();
  const poster = path.replace(/\.[a-z0-9]+$/, ".thumb.jpg");
  let thumbnail: string | null = null;
  if (preview) {
    report("미리보기 저장 중");
    const result = await transport.put(
      poster,
      preview.blob,
      "image/jpeg",
      signal,
    );
    thumbnail = result?.path ?? poster;
    signal.throwIfAborted();
  }
  // Once the insert starts we must resolve its outcome even if the user
  // cancels the rest of the queue. The same UUID is retained on every retry.
  report("앨범에 등록 중");
  await transport.register({
    ...details,
    id: original?.id ?? id,
    mime,
    path: original?.path ?? path,
    file_size: file.size,
    thumbnail_path: thumbnail,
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
