import {
  MAX_ZOOM,
  MIN_ZOOM,
  sameView,
  validPoint,
  type MapPoint,
  type MapView,
  type Pixel,
} from "./mapGeometry.ts";

import type { Geocoder } from "./homeGeocode.ts";

type Coord = { lat(): number; lng(): number };
type NativeMarker = {
  setMap(map: MapInstance | null): void;
  setPosition(position: Coord): void;
  setZIndex(value: number): void;
};

export type MarkerLayout = {
  width: number;
  height: number;
  anchorX: number;
  anchorY: number;
};
type MapInstance = {
  getCenter(): Coord;
  getZoom(): number;
  updateBy(center: Coord, zoom: number): void;
  morph?(center: Coord, zoom: number, options: { duration: number }): void;
  getProjection(): {
    fromCoordToOffset(point: Coord): Pixel;
    fromOffsetToCoord(offset: Pixel): Coord;
  };
  autoResize(): void;
  destroy(): void;
};
type SDK = {
  Service?: Geocoder & {
    reverseGeocode?: (
      args: { coords: Coord; orders: string },
      done: (status: number, result?: {
        v2?: { address?: { roadAddress?: string; jibunAddress?: string } }
      }) => void,
    ) => void;
  };
  Map: new (el: HTMLElement, options: Record<string, unknown>) => MapInstance;
  Marker: new (options: Record<string, unknown>) => NativeMarker;
  Size: new (width: number, height: number) => unknown;
  LatLng: new (lat: number, lng: number) => Coord;
  Point: new (x: number, y: number) => Pixel;
  Event: {
    addListener(
      map: MapInstance | NativeMarker,
      event: string,
      handler: (e: { coord?: Coord }) => void,
    ): unknown;
    removeListener(listener: unknown): void;
  };
};
type MapWindow = Window & {
  naver?: { maps?: SDK };
  navermap_authFailure?: () => void;
  saitnalMapReady?: () => void;
};

// Called only for a user-selected pin, never on camera movement.
export function lookupPinAddress(point: MapPoint): Promise<string> {
  const sdk = (window as MapWindow).naver?.maps;
  const service = sdk?.Service;
  if (!sdk || !service?.reverseGeocode || !validPoint(point)) return Promise.resolve("");
  return new Promise(resolve => {
    const timer = window.setTimeout(() => resolve(""), 6000);
    try {
      service.reverseGeocode!({
        coords: new sdk.LatLng(point.lat, point.lng),
        orders: "roadaddr,addr",
      }, (status, result) => {
        window.clearTimeout(timer);
        const address = result?.v2?.address;
        resolve(status === service.Status.OK ? address?.roadAddress || address?.jibunAddress || "" : "");
      });
    } catch {
      window.clearTimeout(timer);
      resolve("");
    }
  });
}

let loading: Promise<SDK> | undefined;
const failures = new Set<() => void>();
let previousAuthFailure: (() => void) | undefined;

function onAuthFailure() {
  const previous = previousAuthFailure;
  for (const fail of Array.from(failures)) fail();
  previous?.();
}

function releaseListener(listener: () => void) {
  const win = window as MapWindow;
  failures.delete(listener);
  if (!failures.size && win.navermap_authFailure === onAuthFailure) {
    win.navermap_authFailure = previousAuthFailure;
    previousAuthFailure = undefined;
  }
}

// The main map and the picker's map may coexist. Load the SDK once and
// remove per-map listeners on unmount without destroying the other view.
export function loadSDK(key: string): Promise<SDK> {
  const win = window as MapWindow;
  if (loading) return loading;
  if (win.naver?.maps?.Map) return Promise.resolve(win.naver.maps);
  loading = new Promise<SDK>((resolve, reject) => {
    let script: HTMLScriptElement;
    const done = () => {
      window.clearTimeout(timer);
      delete win.saitnalMapReady;
      script.onerror = null;
      releaseListener(fail);
      loading = undefined;
    };
    const fail = () => {
      done();
      script.remove();
      reject(new Error("네이버 지도를 불러오지 못했어요."));
    };
    const timer = window.setTimeout(fail, 12000);
    failures.add(fail);
    // Share one retry and the original deadline across all mounted maps.
    // Auth failures and timeouts go straight to fail without retrying.
    function request(retry: boolean) {
      const incomplete = () => {
        // The loader itself owns one failure listener.
        if (!retry || failures.size <= 1 || win.navigator?.onLine === false)
          return fail();
        script.onerror = null;
        script.remove();
        request(false);
      };
      const finish = () => {
        if (win.saitnalMapReady !== onReady) return;
        const sdk = win.naver?.maps;
        if (!sdk?.Map) return incomplete();
        done();
        resolve(sdk);
      };
      // The SDK can invoke the callback before assigning window.naver.
      // Wait until the script has finished evaluating before retrying.
      const onReady = () => {
        if (win.naver?.maps?.Map) finish();
        else window.setTimeout(finish, 0);
      };
      win.saitnalMapReady = onReady;
      script = document.createElement("script");
      script.async = true;
      script.onerror = incomplete;
      script.src =
        "https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=" +
        encodeURIComponent(key) +
        "&submodules=geocoder&callback=saitnalMapReady";
      document.head.appendChild(script);
    }
    request(true);
  });
  return loading;
}

type Hooks = {
  ready: () => void;
  failed: (reason: "auth" | "loading") => void;
  draw: () => void;
  idle: (view: MapView) => void;
  click: (point: MapPoint) => void;
  moving?: (moving: boolean) => void;
  dragStart?: () => void;
  active?: () => boolean;
};

export function mountNaver(
  host: HTMLElement,
  key: string,
  initial: MapView,
  hooks: Hooks,
  locked = false,
) {
  const win = window as MapWindow;
  let sdk: SDK | undefined, map: MapInstance | undefined;
  let ready = false,
    stopped = false;
  let moving = false;
  let zooming = false;
  let target = initial;
  let timer: number | undefined;
  const listeners: unknown[] = [];
  const detachMarkers = new Set<() => void>();
  const toCoord = ({ lat, lng }: MapPoint) => new sdk!.LatLng(lat, lng);
  const point = (at: Coord) => ({ lat: at.lat(), lng: at.lng() });
  function read() {
    return { center: point(map!.getCenter()), zoom: map!.getZoom() };
  }
  function beginMotion() {
    if (!ready || moving) return;
    moving = true;
    hooks.moving?.(true);
  }
  function set(view: MapView, animate = false) {
    target = view;
    if (!ready || !map || sameView(read(), view)) return;
    const center = toCoord(view.center);
    if (
      animate &&
      map.morph &&
      !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
    )
      map.morph(center, view.zoom, { duration: 280 });
    else map.updateBy(center, view.zoom);
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    ready = false;
    window.clearTimeout(timer);
    releaseListener(denied);
    for (const detach of detachMarkers) detach();
    for (const listener of listeners) sdk?.Event.removeListener(listener);
    map?.destroy();
    map = undefined;
  }
  function fail(reason: "auth" | "loading") {
    if (stopped) return;
    stop();
    hooks.failed(reason);
  }
  function denied() {
    fail("auth");
  }
  if (win.navermap_authFailure !== onAuthFailure) {
    previousAuthFailure = win.navermap_authFailure;
    win.navermap_authFailure = onAuthFailure;
  }
  failures.add(denied);
  function attach(api: SDK) {
    map = new api.Map(host, {
      center: toCoord(target.center),
      zoom: target.zoom,
      minZoom: MIN_ZOOM,
      maxZoom: MAX_ZOOM,
      // Keep marker panes visible and moving with tiles throughout pinch zoom.
      overlayZoomEffect: "all",
      // When zooming out, merging nearby pins while the old
      // tiles fade can leave the SDK overlay at 2× until tilesloaded.
      // Keep zoom motion, but switch the finished tiles without a fade.
      tileTransition: false,
      zoomControl: false,
      scaleControl: false,
      mapTypeControl: false,
      keyboardShortcuts: false,
      scrollWheel: false,
      disableDoubleClickZoom: true,
      draggable: !locked,
      disableKineticPan: locked,
      pinchZoom: !locked,
      disableDoubleTapZoom: locked,
      disableTwoFingerTapZoom: locked,
    });
    if (stopped) {
      map.destroy();
      map = undefined;
      return;
    }
    const instance = map;
    function listen(
      event: string,
      handler: (event: { coord?: Coord }) => void,
    ) {
      listeners.push(api.Event.addListener(instance, event, handler));
    }
    timer = window.setTimeout(() => fail("loading"), 12000);
    listen("init", () => {
      if (stopped) return;
      window.clearTimeout(timer);
      ready = true;
      set(target);
      hooks.ready();
    });
    // Native markers move with the tiles. React only needs to refresh
    // cluster membership as a new area comes into view.
    listen("bounds_changed", () => {
      if (!zooming) hooks.draw();
    });
    // dragend only means the finger lifted. Momentum and pinch zoom may
    // still move the map. Publish the final center before enabling confirm.
    let dragging = false;
    function drag() {
      if (!ready || locked || dragging) return;
      dragging = true;
      beginMotion();
      hooks.dragStart?.();
    }
    listen("dragstart", drag);
    listen("pinch", drag);
    listen("center_changed", beginMotion);
    listen("zoom_changed", () => {
      zooming = true;
      beginMotion();
    });
    listen("idle", () => {
      dragging = false;
      if (ready && map) {
        const view = read();
        if (!validPoint(view.center) || !Number.isFinite(view.zoom)) return;
        zooming = false;
        hooks.idle(view);
        if (moving && !stopped) {
          moving = false;
          hooks.moving?.(false);
        }
      }
    });
    listen("click", (event) => {
      if (ready && !locked && event.coord) {
        const clicked = point(event.coord);
        if (validPoint(clicked)) hooks.click(clicked);
      }
    });
  }
  // A list, tab switch or sheet can hide the host while maps.js is in
  // flight. Wait for the next visible resize instead of mounting at 0×0.
  function resize() {
    if (
      stopped ||
      !sdk ||
      !host.clientWidth ||
      !host.clientHeight ||
      document.hidden ||
      hooks.active?.() === false
    )
      return;
    try {
      if (!map) attach(sdk);
      else if (ready) map.autoResize();
    } catch {
      fail("loading");
    }
  }
  void loadSDK(key)
    .then((api) => {
      if (stopped) return;
      sdk = api;
      resize();
    })
    .catch(() => fail("loading"));

  // NAVER offsets are relative to its movable overlay pane. Gestures and
  // the visible-cluster query use the stationary map container instead.
  // Anchor both directions to the live center, including after pans/resizes.
  function viewport(instance: MapInstance) {
    const projection = instance.getProjection();
    const center = projection.fromCoordToOffset(instance.getCenter());
    return {
      projection,
      left: center.x - host.clientWidth / 2,
      top: center.y - host.clientHeight / 2,
    };
  }

  // The HTMLElement belongs to React. NAVER positions its wrapper, including
  // during zoom transitions when map.getCenter() only describes the target.
  function marker(
    content: HTMLElement,
    layout: MarkerLayout,
    at: MapPoint,
    order: number,
    click?: () => void,
  ) {
    if (!ready || !map || !sdk || !validPoint(at)) return;
    const api = sdk;
    const pin = new api.Marker({
      map,
      position: toCoord(at),
      icon: {
        content,
        size: new api.Size(layout.width, layout.height),
        anchor: new api.Point(layout.anchorX, layout.anchorY),
      },
      zIndex: order,
      clickable: !!click,
      draggable: false,
    });
    const listener = click && api.Event.addListener(pin, "click", click);
    let current = at;
    function detach() {
      if (!detachMarkers.delete(detach)) return;
      if (listener != null) api.Event.removeListener(listener);
      pin.setMap(null);
    }
    detachMarkers.add(detach);
    return {
      detach,
      update(next: MapPoint, zIndex: number) {
        if (!detachMarkers.has(detach) || !validPoint(next)) return;
        if (current.lat !== next.lat || current.lng !== next.lng) {
          pin.setPosition(toCoord(next));
          current = next;
        }
        if (order !== zIndex) {
          pin.setZIndex(zIndex);
          order = zIndex;
        }
      },
    };
  }

  // Snapshot the projection and the DOM size once per cluster pass.
  function projector() {
    if (!ready || !map) return () => ({ x: NaN, y: NaN });
    const { projection, left, top } = viewport(map);
    return (p: MapPoint): Pixel => {
      const offset = projection.fromCoordToOffset(toCoord(p));
      return { x: offset.x - left, y: offset.y - top };
    };
  }

  return {
    set,
    stop,
    resize,
    marker,
    currentView: () => (ready && map ? read() : undefined),
    projector,
    project: (p: MapPoint) => projector()(p),
    unproject: ({ x, y }: Pixel): MapPoint | null => {
      if (!ready || !sdk || !map || !Number.isFinite(x) || !Number.isFinite(y))
        return null;
      const { projection, left, top } = viewport(map);
      const position = projection.fromOffsetToCoord(
        new sdk.Point(x + left, y + top),
      );
      const coord = point(position);
      return validPoint(coord) ? coord : null;
    },
  };
}
