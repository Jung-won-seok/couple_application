import { koreaDay } from "./calendar.ts";

// Read only bounded metadata slices. Do not decode the picture, retain GPS
// fields, or send EXIF data to a third-party service to determine the day.
function exifDay(bytes: Uint8Array): string | undefined {
  // JPEG APP1 and HEIC EXIF items both contain a TIFF header. Compressed
  // pixel data can resemble a header, so require a valid IFD and date tags.
  const base = bytes.findIndex(
    (b, i) =>
      (b === 73 &&
        bytes[i + 1] === 73 &&
        bytes[i + 2] === 42 &&
        bytes[i + 3] === 0) ||
      (b === 77 &&
        bytes[i + 1] === 77 &&
        bytes[i + 2] === 0 &&
        bytes[i + 3] === 42),
  );
  if (base < 0) return;
  const tiff = new DataView(
    bytes.buffer,
    bytes.byteOffset + base,
    bytes.length - base,
  );
  const little = bytes[base] === 73;
  const u16 = (p: number) => tiff.getUint16(p, little);
  const u32 = (p: number) => tiff.getUint32(p, little);
  function field(ifd: number, tag: number) {
    if (ifd < 8) return;
    const entries = Math.min(512, u16(ifd));
    for (let i = 0; i < entries; i++) {
      const p = ifd + 2 + i * 12;
      if (u16(p) === tag) return p;
    }
  }
  const exif = field(u32(4), 0x8769);
  if (exif === undefined) return;
  const info = u32(exif + 8);
  function stringField(tag: number, length: number) {
    const p = field(info, tag);
    if (!p || u16(p + 2) !== 2 || u32(p + 4) < length) return "";
    const start = base + u32(p + 8);
    return String.fromCharCode(...bytes.subarray(start, start + length));
  }
  const date = stringField(0x9003, 19) || stringField(0x9004, 19);
  if (!/^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(date)) return;
  const datePart = date.slice(0, 10).replaceAll(":", "-");
  const offset = stringField(0x9011, 6);
  const zone = /^[+-]\d\d:\d\d$/.test(offset) ? offset : "+09:00";
  const ms = Date.parse(datePart + "T" + date.slice(11) + zone);
  if (Number.isFinite(ms)) return koreaDay(new Date(ms));
}

// MP4/MOV may put moov at either end. Skip mdat without loading it into RAM.
async function movieDay(file: Blob): Promise<string | undefined> {
  let end = file.size;
  for (let start = 0, i = 0; start + 8 <= end && i < 64; i++) {
    const view = new DataView(
      await file.slice(start, start + 32).arrayBuffer(),
    );
    const size = view.getUint32(0);
    const kind = view.getUint32(4);
    const header = size === 1 ? 16 : 8;
    const length =
      size === 1 ? Number(view.getBigUint64(8)) : size || end - start;
    if (length < header || length > end - start) return;
    if (kind === 0x6d6f6f76) {
      // moov
      end = start + length;
      start += header;
    } else if (kind === 0x6d766864) {
      // mvhd, seconds since 1904 UTC
      const wide = view.getUint8(header) === 1;
      if (length < header + (wide ? 12 : 8)) return;
      const seconds = wide
        ? Number(view.getBigUint64(header + 4))
        : view.getUint32(header + 4);
      const ms = (seconds - 2082844800) * 1000;
      if (ms > 0 && ms <= Date.now() + 86400000) return koreaDay(new Date(ms));
      return;
    } else start += length;
  }
}

export async function captureDay(file: File, mime: string, today: string) {
  try {
    const day = mime.startsWith("video/")
      ? await movieDay(file)
      : exifDay(new Uint8Array(await file.slice(0, 512 * 1024).arrayBuffer()));
    if (day) return day;
  } catch {
    // Truncated or absent metadata should never block an upload.
  }
  const modified = new Date(file.lastModified);
  return modified.getTime() > 0 && modified.getUTCFullYear() < 10000
    ? koreaDay(modified)
    : today;
}
