// A foreground check may run on pageshow, focus and visibilitychange in
// the same frame. Share its request and rate-limit the next burst.
export function versionReader(read: (signal: AbortSignal) => Promise<string>) {
  let nextCheck = 0;
  let active: Promise<string> | undefined;
  let controller: AbortController | undefined;

  function check(manual = false) {
    if (active) return active;
    if (!manual && Date.now() < nextCheck) return;
    const request = new AbortController();
    controller = request;
    const timeout = setTimeout(() => request.abort(), 8000);
    active = read(request.signal)
      .then((version) => {
        if (
          typeof version !== "string" ||
          !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(version)
        )
          throw Error("Invalid build");
        nextCheck = Date.now() + 120_000;
        return version;
      })
      .catch((error) => {
        nextCheck = Date.now() + 15_000;
        throw error;
      })
      .finally(() => {
        clearTimeout(timeout);
        active = undefined;
      });
    return active;
  }

  return { check, abort: () => controller?.abort() };
}

// Covers async writes that can outlive the component that started them.
let activeWrites = 0;
export async function protectWrite<T>(work: () => Promise<T>): Promise<T> {
  activeWrites++;
  try {
    return await work();
  } finally {
    activeWrites--;
  }
}

export function updateBlocked() {
  return (
    activeWrites > 0 ||
    document.hidden ||
    !!document.querySelector(
      'dialog[open], [aria-busy="true"], [data-editing], input:focus, textarea:focus, [contenteditable="true"]:focus',
    )
  );
}
