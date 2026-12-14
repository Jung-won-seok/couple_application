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

export type Cluster<T> = Pixel & { items: T[] };
type Candidate = { id: string; lat: number | null; lng: number | null };

// Anchor each cluster to an actual pin. A selected place always leads its
// cluster, including when several records have exactly the same coordinates.
export function clusterPins<T extends Candidate>(
  places: readonly T[],
  project: (point: MapPoint) => Pixel,
  width: number,
  height: number,
  selectedId?: string,
): Cluster<T>[] {
  const groups: Cluster<T>[] = [];
  const grid = new Map<string, Cluster<T>>();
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
      x < 0 ||
      x > width ||
      y < 0 ||
      y > height
    )
      continue;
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
      const group = { x, y, items: [place] };
      grid.set(col + ":" + row, group);
      groups.push(group);
    }
  }
  return groups;
}
