export type MapPoint = { lat: number; lng: number };
export type Pixel = { x: number; y: number };
export type MapView = { center: MapPoint; zoom: number };
export const MIN_ZOOM = 6;
export const MAX_ZOOM = 21;

export function validPoint(point: {
  lat: number | null;
  lng: number | null;
}): point is MapPoint {
  return (
    Number.isFinite(point.lat) &&
    point.lat !== null &&
    Math.abs(point.lat) <= 85.05112878 &&
    Number.isFinite(point.lng) &&
    point.lng !== null &&
    Math.abs(point.lng) <= 180
  );
}

export function level(value: number) {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Math.round(value)));
}

export function sameView(a: MapView, b: MapView) {
  return (
    a.zoom === b.zoom &&
    Math.abs(a.center.lat - b.center.lat) < 1e-7 &&
    Math.abs(a.center.lng - b.center.lng) < 1e-7
  );
}

// Web Mercator, used only for the offline demo. The real map supplies its
// own projection, so dropping a pin always matches the displayed tiles.
export function demoPixel(point: MapPoint, zoom: number): Pixel {
  const scale = 256 * 2 ** zoom;
  return {
    x: (scale * (point.lng + 180)) / 360,
    y:
      (scale *
        (1 - Math.asinh(Math.tan((point.lat * Math.PI) / 180)) / Math.PI)) /
      2,
  };
}

export function demoOffset(view: MapView, dx: number, dy: number): MapPoint {
  const base = demoPixel(view.center, view.zoom);
  const scale = 256 * 2 ** view.zoom;
  const clamp = (x: number) => Math.max(0, Math.min(1, x / scale));
  return {
    lng: clamp(base.x + dx) * 360 - 180,
    lat:
      (180 / Math.PI) *
      Math.atan(Math.sinh(Math.PI * (1 - 2 * clamp(base.y + dy)))),
  };
}

export type Cluster<T> = Pixel & { items: T[]; buffered?: true };
type Candidate = { id: string; lat: number | null; lng: number | null };

// An overview zoom may round several locations to the same screen pixel.
// Estimate their spread in metres before deciding whether to zoom or list.
export function expandCluster(
  items: readonly Candidate[],
  zoom: number,
): MapView | null {
  if (zoom >= MAX_ZOOM || items.length < 2) return null;
  let north = -90,
    south = 90,
    east = -180,
    west = 180;
  for (const p of items) {
    if (!validPoint(p)) return null;
    north = Math.max(north, p.lat);
    south = Math.min(south, p.lat);
    east = Math.max(east, p.lng);
    west = Math.min(west, p.lng);
  }
  const center = { lat: (north + south) / 2, lng: (east + west) / 2 };
  const cosine = Math.cos((center.lat * Math.PI) / 180);
  const span = Math.max(east - west, (north - south) / cosine);
  // At one address a second tap at maximum zoom is not useful.
  if (span * cosine * 111320 < 12) return null;
  return {
    center,
    zoom: level(
      Math.max(zoom + 1, Math.ceil(Math.log2((360 * 62) / (256 * span)))),
    ),
  };
}

// Put the selected point in the visible part of the map. The sheet is
// measured from the viewport edge, which need not be the bottom of the map.
export function focusOffset(
  rect: { height: number; bottom: number },
  viewportHeight: number,
  sheetHeight: number,
) {
  const covered = Math.max(0, rect.bottom - viewportHeight + sheetHeight);
  const visible = rect.height - covered;
  if (visible < 110) return null;
  return covered / 2;
}

// Observe in capture phase without claiming the SDK's pointer capture or
// blocking native drag, scroll or pinch. The next pointer cancels this hold.
export function observeMapHold(
  surface: EventTarget,
  start: Pick<PointerEvent, "clientX" | "clientY" | "pointerId">,
  onHold: () => void,
) {
  const { clientX, clientY, pointerId } = start;
  const controller = new AbortController();
  const options = { capture: true, passive: true, signal: controller.signal };
  const timeout = setTimeout(() => {
    cancel();
    onHold();
  }, 500);
  function cancel() {
    clearTimeout(timeout);
    controller.abort();
  }
  for (const type of [
    "pointerup",
    "pointercancel",
    "pointerdown",
    "lostpointercapture",
    "scroll",
    "visibilitychange",
  ])
    surface.addEventListener(type, cancel, options);
  surface.addEventListener(
    "pointermove",
    (event) => {
      const p = event as PointerEvent;
      if (
        p.pointerId !== pointerId ||
        Math.hypot(p.clientX - clientX, p.clientY - clientY) >= 5
      )
        cancel();
    },
    options,
  );
  return cancel;
}

// Anchor each cluster to an actual pin. A selected place always leads its
// cluster, including when several records have exactly the same coordinates.
export function clusterPins<T extends Candidate>(
  places: readonly T[],
  project: (point: MapPoint) => Pixel,
  width: number,
  height: number,
  selectedId?: string,
  padding = 0,
): Cluster<T>[] {
  const groups: Cluster<T>[] = [];
  // Stage nearby native markers before a pan exposes them. Offscreen points
  // must never absorb a visible cluster or count towards "이 지역 보기".
  const visible = new Map<string, Cluster<T>>();
  const buffer = new Map<string, Cluster<T>>();
  const size = 46;
  const selected = places.find((p) => p.id === selectedId);
  const ordered = selected
    ? [selected, ...places.filter((p) => p !== selected)]
    : places;
  for (const place of ordered) {
    if (!validPoint(place)) continue;
    const { x, y } = project(place);
    if (
      !Number.isFinite(x) ||
      !Number.isFinite(y) ||
      x < -padding ||
      x > width + padding ||
      y < -padding ||
      y > height + padding
    )
      continue;
    const offscreen = x < 0 || x > width || y < 0 || y > height;
    const grid = offscreen ? buffer : visible;
    const col = Math.floor(x / size),
      row = Math.floor(y / size);
    let near: Cluster<T> | undefined;
    for (let i = col - 1; i <= col + 1 && !near; i++) {
      for (let j = row - 1; j <= row + 1; j++) {
        const other = grid.get(i + ":" + j);
        if (
          other &&
          Math.abs(x - other.x) < size &&
          Math.abs(y - other.y) < size
        ) {
          near = other;
          break;
        }
      }
    }
    if (near) near.items.push(place);
    else {
      const group: Cluster<T> = { x, y, items: [place] };
      if (offscreen) group.buffered = true;
      grid.set(col + ":" + row, group);
      groups.push(group);
    }
  }
  return groups;
}
