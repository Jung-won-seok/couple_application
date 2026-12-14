type Thumbnail = {
  blob: Blob;
  /** Display dimensions of the source, not the resized JPEG. */
  width: number;
  height: number;
  duration: number | null;
};

const unavailable = () => new Error("이 기기에서 미리보기를 만들 수 없어요.");

// Set listeners before loading or seeking. A cancelled read must not leave
// either a pending promise or listeners on the previous file.
function waitFor(
  media: HTMLImageElement | HTMLVideoElement,
  events: string[],
  signal: AbortSignal,
  start: () => void,
  ready: () => boolean = () => true,
) {
  return new Promise<void>((resolve, reject) => {
    function finish(error?: unknown) {
      for (const event of events) media.removeEventListener(event, check);
      media.removeEventListener("error", fail);
      signal.removeEventListener("abort", cancel);
      if (error) reject(error);
      else resolve();
    }
    function check() {
      if (ready()) finish();
    }
    const fail = () => finish(unavailable());
    const cancel = () =>
      finish(signal.reason ?? new DOMException("", "AbortError"));
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel);
    media.addEventListener("error", fail);
    for (const event of events) media.addEventListener(event, check);
    try {
      start();
    } catch {
      fail();
    }
  });
}

function jpeg(canvas: HTMLCanvasElement, signal: AbortSignal) {
  return new Promise<Blob>((resolve, reject) => {
    const cancel = () =>
      reject(signal.reason ?? new DOMException("", "AbortError"));
    if (signal.aborted) return cancel();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      canvas.toBlob(
        (blob) => {
          signal.removeEventListener("abort", cancel);
          if (blob?.size && blob.type === "image/jpeg") resolve(blob);
          else reject(unavailable());
        },
        "image/jpeg",
        0.82,
      );
    } catch {
      signal.removeEventListener("abort", cancel);
      reject(unavailable());
    }
  });
}

// Sample the small downscaled canvas, not the full-resolution video. Ignore
// sparse bright pixels such as a timestamp over an otherwise black frame.
function blackFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
) {
  const pixels = ctx.getImageData(0, 0, width, height).data;
  const stride = Math.max(1, Math.floor((width * height) / 2048)) * 4;
  let bright = 0;
  for (let i = 0; i < pixels.length; i += stride) {
    if (Math.max(pixels[i], pixels[i + 1], pixels[i + 2]) > 20) bright++;
  }
  return bright < (pixels.length / stride) * 0.02;
}

// On a paused, detached video, "seeked" can fire while drawImage still sees
// the previous frame. Bound the wait even if the tab stops presenting frames.
function waitForFrame(video: HTMLVideoElement, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    let handle: number | undefined;
    const timer = setTimeout(finish, 80);
    function finish() {
      clearTimeout(timer);
      if (handle !== undefined) video.cancelVideoFrameCallback?.(handle);
      signal.removeEventListener("abort", finish);
      if (signal.aborted) reject(signal.reason);
      else resolve();
    }
    signal.addEventListener("abort", finish, { once: true });
    handle = video.requestVideoFrameCallback?.(finish);
  });
}

/**
 * Accept a local file or an existing private signed URL. Use native image and
 * video decoders so orientation is applied once, without playing the video
 * or sending the original to a transcoder. Callers can fall back to a tile.
 */
export async function makeThumbnail(
  source: Blob | string,
  mime: string,
  signal?: AbortSignal,
): Promise<Thumbnail> {
  if (signal?.aborted)
    throw signal.reason ?? new DOMException("", "AbortError");
  if (!/^(image|video)\//.test(mime) || typeof document === "undefined")
    throw unavailable();

  const video = mime.startsWith("video/")
    ? document.createElement("video")
    : null;
  const image = video ? null : document.createElement("img");
  const media = video ?? image!;
  const canvas = document.createElement("canvas");
  const remote = typeof source === "string";
  const url = remote ? source : URL.createObjectURL(source);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort, { once: true });
  const timeout = setTimeout(
    () => {
      controller.abort(
        new DOMException("미리보기 생성 시간이 초과됐어요.", "TimeoutError"),
      );
    },
    remote ? 16000 : 8000,
  );
  try {
    const { signal: deadline } = controller;
    if (remote) media.crossOrigin = "anonymous";
    if (video) {
      video.playsInline = true;
      video.muted = true;
      video.preload = "auto";
    }
    await waitFor(media, [video ? "loadedmetadata" : "load"], deadline, () => {
      media.src = url;
      video?.load();
    });
    const width = video ? video.videoWidth : image!.naturalWidth;
    const height = video ? video.videoHeight : image!.naturalHeight;
    if (!width || !height) throw unavailable();
    const scale = Math.min(1, 600 / Math.max(width, height));
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    const ctx = canvas.getContext("2d", { willReadFrequently: !!video });
    if (!ctx) throw unavailable();

    // Some WebM recordings only expose a finite duration after decoding.
    const seconds = () =>
      video && Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : null;
    const duration = seconds();
    const times = duration
      ? [Math.min(1, duration * 0.2), duration * 0.5, duration * 0.8]
      : [0];
    for (const time of times) {
      if (video) {
        const ready = () => !video.seeking && video.readyState >= 2;
        const seek = video.currentTime !== time;
        if (seek || !ready()) {
          await waitFor(
            video,
            ["seeked", "loadeddata", "canplay"],
            deadline,
            () => {
              if (seek) video.currentTime = time;
            },
            ready,
          );
        }
      } else {
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
      }
      ctx.drawImage(media, 0, 0, canvas.width, canvas.height);
      if (video && blackFrame(ctx, canvas.width, canvas.height)) {
        if (typeof video.requestVideoFrameCallback !== "function") continue;
        await waitForFrame(video, deadline);
        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
        if (blackFrame(ctx, canvas.width, canvas.height)) continue;
      }
      return {
        blob: await jpeg(canvas, deadline),
        width,
        height,
        duration: seconds(),
      };
    }
    throw unavailable();
  } finally {
    clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
    // iOS keeps the decoder and canvas backing store alive until released.
    media.removeAttribute("src");
    video?.load();
    canvas.width = canvas.height = 0;
    if (!remote) URL.revokeObjectURL(url);
  }
}
