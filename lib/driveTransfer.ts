// A File handle is lost when iOS discards a page. Before reusing parts on
// reselection, check every byte, not just the filename/mtime or edge samples.
// Local storage only contains a scoped digest and an opaque client job UUID.
const piece = 4 * 1024 * 1024;
type Resume = { key: string; id: string };
const running = new Map<string, Resume>();

export async function resumeDrive(
  uid: string,
  id: string,
  mime: string,
  file: Blob,
  signal: AbortSignal,
) {
  const job = uid + ":" + id;
  const known = running.get(job);
  signal.throwIfAborted();
  if (known) return known.id;
  const leaves = new Uint8Array(Math.ceil(file.size / piece) * 32);
  for (let offset = 0; offset < file.size; offset += piece) {
    signal.throwIfAborted();
    const slice = await file.slice(offset, offset + piece).arrayBuffer();
    const hash = await crypto.subtle.digest("SHA-256", slice);
    leaves.set(new Uint8Array(hash), (offset / piece) * 32);
  }
  const sum = new Uint8Array(await crypto.subtle.digest("SHA-256", leaves));
  signal.throwIfAborted();
  const key =
    "saitnal:drive-job:" +
    uid +
    ":" +
    mime +
    ":" +
    Array.from(sum, (n) => n.toString(16).padStart(2, "0")).join("");
  let requestId = id;
  try {
    const prior = localStorage.getItem(key);
    if (prior && /^[a-f0-9-]{36}$/i.test(prior)) requestId = prior;
    else localStorage.setItem(key, id);
  } catch {
    // Private mode still supports retries in this form.
  }
  running.set(job, { key, id: requestId });
  return requestId;
}

export function driveJob(uid: string, id: string) {
  return running.get(uid + ":" + id)?.id;
}

export function finishDrive(uid: string, id: string) {
  const job = uid + ":" + id;
  const record = running.get(job);
  running.delete(job);
  if (!record) return;
  try {
    if (localStorage.getItem(record.key) === record.id)
      localStorage.removeItem(record.key);
  } catch {}
}
