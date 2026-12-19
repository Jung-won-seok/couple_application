import {
  geometry,
  type Edit,
  type Theme,
  type Size,
  themePath,
  themes,
} from "./appIcons";

export type Choice = { theme: Theme } | { photo: Blob };
// One rendered PNG or one public preset per account in this browser.
// No intermediate edits, album paths or original files survive closing the sheet.
export async function localChoice(
  key: string,
  write?: Choice | null,
): Promise<Choice> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open("saitnal-icons", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("choices");
    req.onerror = () => reject(Error());
    req.onsuccess = () => resolve(req.result);
  });
  try {
    return await new Promise<Choice>((resolve, reject) => {
      const tx = db.transaction(
        "choices",
        write === undefined ? "readonly" : "readwrite",
      );
      const store = tx.objectStore("choices");
      if (write === null) store.delete(key);
      else if (write) store.put(write, key);
      const get = store.get(key);
      tx.oncomplete = () => {
        const value = get.result;
        resolve(
          value?.photo instanceof Blob && value.photo.type === "image/png"
            ? { photo: value.photo }
            : {
                theme:
                  themes.find(([k]) => k === value?.theme)?.[0] ?? "default",
              },
        );
      };
      tx.onabort = () => reject(Error());
    });
  } finally {
    db.close();
  }
}

export async function decodePhoto(file: Blob) {
  if (!file.size || file.size > 32 * 1024 * 1024) throw Error("size");
  const bytes = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const ascii = String.fromCharCode(...bytes);
  const heic = /^....ftyp(hei[cxfsv]|hev[cxs]|mif1|msf1)/s.test(ascii);
  if (
    !(bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) &&
    !ascii.startsWith("\x89PNG\r\n\x1a\n") &&
    !/^RIFF....WEBP/s.test(ascii) &&
    !heic
  )
    throw Error("format");
  const img = new Image();
  const src = URL.createObjectURL(file);
  try {
    img.src = src;
    await img.decode();
    if (
      !img.naturalWidth ||
      !img.naturalHeight ||
      img.naturalWidth * img.naturalHeight > 64_000_000
    )
      throw Error();
    // Downsample before interactive redraws. Decoding via img respects phone orientation.
    const ratio = Math.min(
      1,
      4096 / Math.max(img.naturalWidth, img.naturalHeight),
    );
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1, Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext("2d");
    if (!ctx) throw Error();
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } catch {
    throw Error(heic ? "heic" : "format");
  } finally {
    URL.revokeObjectURL(src);
    img.removeAttribute("src");
  }
}

export function drawPhoto(
  canvas: HTMLCanvasElement,
  source: HTMLCanvasElement,
  edit: Edit,
  decoration?: HTMLImageElement,
) {
  const g = canvas.getContext("2d")!;
  const n = canvas.width;
  const { scale, x, y } = geometry(edit, source.width, source.height);
  g.fillStyle = edit.bg;
  g.fillRect(0, 0, n, n);
  g.save();
  g.translate((0.5 + x) * n, (0.5 + y) * n);
  g.rotate((edit.turn * Math.PI) / 2);
  g.scale(n * scale, n * scale);
  g.imageSmoothingQuality = "high";
  g.drawImage(source, -source.width / 2, -source.height / 2);
  g.restore();
  if (edit.width) {
    const line = (n * edit.width) / 100;
    g.strokeStyle = edit.border;
    g.lineWidth = line;
    g.strokeRect(line / 2, line / 2, n - line, n - line);
  }
  if (decoration) {
    g.save();
    g.beginPath();
    g.arc(n * 0.755, n * 0.755, n * 0.13, 0, Math.PI * 2);
    g.fillStyle = "#fff";
    g.fill();
    g.clip();
    g.drawImage(decoration, n * 0.625, n * 0.625, n * 0.26, n * 0.26);
    g.restore();
  }
}
export function png(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(Error())), "image/png"),
  );
}

export async function exportIcon(
  choice: Choice,
  size: Size,
  signal: AbortSignal,
) {
  if ("theme" in choice) {
    const response = await fetch(
      themePath(choice.theme) + "/" + size + ".png",
      { signal },
    );
    if (
      !response.ok ||
      !response.headers.get("content-type")?.includes("image/png")
    )
      throw Error();
    return response.blob();
  }
  if (size === 1024) return choice.photo;
  const image = await decodePhoto(choice.photo);
  if (signal.aborted) {
    image.width = 0;
    throw Error("aborted");
  }
  const n = size === "maskable" ? 512 : size;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = n;
  const ctx = canvas.getContext("2d")!;
  ctx.imageSmoothingQuality = "high";
  // Fit the whole square inside the central 80%-diameter safe circle.
  const pad = size === "maskable" ? Math.ceil(n * 0.22) : 0;
  ctx.fillStyle = "#e6e5ff";
  ctx.fillRect(0, 0, n, n);
  ctx.drawImage(image, pad, pad, n - 2 * pad, n - 2 * pad);
  image.width = 0;
  try {
    return await png(canvas);
  } finally {
    canvas.width = 0;
  }
}
