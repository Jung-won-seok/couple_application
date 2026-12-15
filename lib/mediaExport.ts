// User activation must still be live when navigator.share runs on iOS.
// Prepare only a bounded original, then let a second tap open the share sheet.
export const shareLimit = 32 * 1024 * 1024;

export function shareableSize(bytes: number | null) {
  return bytes !== null && bytes > 0 && bytes <= shareLimit;
}

export async function originalFile(
  url: string,
  name: string,
  mime: string,
  signal: AbortSignal,
) {
  const response = await fetch(url, {
    signal,
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
  });
  const size = Number(response.headers.get("Content-Length"));
  if (!response.ok || !shareableSize(size)) {
    await response.body?.cancel();
    return null;
  }
  const blob = await response.blob();
  if (blob.size !== size) return null;
  return new File([blob], name, { type: mime });
}
