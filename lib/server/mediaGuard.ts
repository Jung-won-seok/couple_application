export class MediaError extends Error {
  status: number;
  reason?: string;
  constructor(status: number, reason?: string) {
    super("Media request failed");
    this.status = status;
    this.reason = reason;
  }
}

export function requireMedia(ok: unknown, status = 400): asserts ok {
  if (!ok) throw new MediaError(status);
}

export function matchesMedia(buffer: Buffer, mime: string) {
  const text = buffer.toString("latin1");
  switch (mime) {
    case "image/jpeg":
      return text.startsWith("\xff\xd8\xff");
    case "image/png":
      return text.startsWith("\x89PNG\r\n\x1a\n");
    case "image/webp":
      return text.startsWith("RIFF") && text.slice(8, 12) === "WEBP";
    case "image/gif":
      return /^GIF8[79]a/.test(text);
    case "video/webm":
      return text.startsWith("\x1a\x45\xdf\xa3") && text.includes("webm");
  }
  if (text.slice(4, 8) !== "ftyp") {
    // Older QuickTime recordings start directly with a movie or a media atom.
    return (
      mime === "video/quicktime" && /^(moov|wide|mdat)$/.test(text.slice(4, 8))
    );
  }
  const brand = text.slice(8, 12);
  switch (mime) {
    case "image/avif":
      return /^(avif|avis)$/.test(brand);
    case "image/heif":
    case "image/heic":
      return /^(heic|heix|hevc|hevx|mif1|msf1|heim|heis)$/.test(brand);
    case "video/quicktime":
      return brand === "qt  ";
    case "video/mp4":
    case "video/x-m4v":
      return /^(iso[m0-9]|mp4[12]|avc1|M4V |M4VH|M4VP|dash|MSNV|F4V )$/.test(
        brand,
      );
    default:
      return false;
  }
}
