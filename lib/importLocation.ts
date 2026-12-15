import { validPoint, type MapPoint, type MapView } from "./mapGeometry.ts";

// The search coordinate is a visual reference only. It must never become
// the default selection when the map initializes, resizes or zooms.
type Position = { view: MapView; point?: MapPoint };
type Preview = Position & { origin: MapPoint; before?: Position };
type Gesture =
  | { type: "reset"; origin: MapPoint }
  | { type: "tap"; point: MapPoint }
  | { type: "view"; view: MapView; dragged: boolean }
  | { type: "adjust" }
  | { type: "cancel" };

export function startPreview({ lat, lng }: MapPoint): Preview {
  const origin = { lat, lng };
  return { origin, view: { center: origin, zoom: 17 } };
}

function samePoint(a: MapPoint, b: MapPoint) {
  return Math.abs(a.lat - b.lat) < 1e-7 && Math.abs(a.lng - b.lng) < 1e-7;
}

function manualPoint(origin: MapPoint, point: MapPoint) {
  if (validPoint(point) && !samePoint(point, origin))
    return { lat: point.lat, lng: point.lng };
}

export function changePreview(state: Preview, event: Gesture): Preview {
  const { point, view, origin, before } = state;
  switch (event.type) {
    case "reset":
      return startPreview(event.origin);
    case "tap":
      return { ...state, point: manualPoint(origin, event.point) };
    case "adjust":
      return {
        origin,
        point,
        view: { center: point ?? origin, zoom: view.zoom },
        before: { view, point },
      };
    case "cancel":
      return before ? { origin, ...before } : state;
    case "view": {
      const center = event.view.center;
      // Ordinary browsing never changes a pin. Only a deliberate gesture in
      // adjustment mode can transfer a newly settled center to the editor.
      let next = point;
      if (before) {
        if (event.dragged && !samePoint(center, view.center))
          next = manualPoint(origin, center);
        else if (point && !samePoint(center, point)) next = undefined;
      }
      return { ...state, view: event.view, point: next };
    }
  }
}
