export type Point = { x: number; y: number };
export type Pose = Point & { scale: number };

export const origin: Pose = { x: 0, y: 0, scale: 1 };

export function measure(a: Point, b?: Point) {
  if (!b) return { ...a, distance: 0 };
  return {
    x: (a.x + b.x) / 2,
    y: (a.y + b.y) / 2,
    distance: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)),
  };
}

// The gesture center is relative to the middle of the viewing area. Keep
// the touched pixel under that center, bounded by the actual letterboxed photo.
export function zoomPhoto(
  initial: Pose,
  from: Point,
  to: Point,
  requested: number,
  bounds: { width: number; height: number; aspect: number },
): Pose {
  const scale = Math.min(5, Math.max(1, requested));
  const { width, height, aspect } = bounds;
  const fitWidth = Math.min(width, height * aspect);
  const fitHeight = Math.min(height, width / aspect);
  const limit = (value: number, overflow: number) => {
    const edge = Math.max(0, overflow / 2);
    return Math.min(edge, Math.max(-edge, value));
  };
  const ratio = scale / initial.scale;
  return {
    scale,
    x: limit(to.x - (from.x - initial.x) * ratio, fitWidth * scale - width),
    y: limit(to.y - (from.y - initial.y) * ratio, fitHeight * scale - height),
  };
}

export function swipeAction(dx: number, dy: number) {
  if (dy >= 74 && dy > Math.abs(dx) * 1.25) return "close";
  if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.25)
    return dx < 0 ? "next" : "previous";
  return null;
}
