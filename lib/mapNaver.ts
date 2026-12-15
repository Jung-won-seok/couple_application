import {
  MAX_ZOOM,
  MIN_ZOOM,
  sameView,
  validPoint,
  type MapPoint,
  type MapView,
  type Pixel,
} from "./mapGeometry.ts";

type Coord = { lat(): number; lng(): number };
type MapInstance = {
  getCenter(): Coord;
  getZoom(): number;
  updateBy(center: Coord, zoom: number): void;
  getProjection(): {
    fromCoordToOffset(point: Coord): Pixel;
    fromOffsetToCoord(offset: Pixel): Coord;
  };
  autoResize(): void;
  destroy(): void;
};
type SDK = {
  Map: new (el: HTMLElement, options: Record<string, unknown>) => MapInstance;
  LatLng: new (lat: number, lng: number) => Coord;
  Point: new (x: number, y: number) => Pixel;
  Event: {
    addListener(
      map: MapInstance,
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
function loadSDK(key: string): Promise<SDK> {
  const win = window as MapWindow;
  if (win.naver?.maps?.Map) return Promise.resolve(win.naver.maps);
  if (loading) return loading;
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
      win.saitnalMapReady = () => {
        const sdk = win.naver?.maps;
        if (!sdk?.Map) return incomplete();
        done();
        resolve(sdk);
      };
      script = document.createElement("script");
      script.async = true;
      script.onerror = incomplete;
      script.src =
        "https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=" +
        encodeURIComponent(key) +
        "&callback=saitnalMapReady";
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
  let target = initial;
  let timer: number | undefined;
  const listeners: unknown[] = [];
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
  function set(view: MapView) {
    target = view;
    if (ready && map && !sameView(read(), view))
      map.updateBy(toCoord(view.center), view.zoom);
  }
  function stop() {
    if (stopped) return;
    stopped = true;
    ready = false;
    window.clearTimeout(timer);
    releaseListener(denied);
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
      zoomControl: false,
      scaleControl: false,
      mapTypeControl: false,
      keyboardShortcuts: false,
      scrollWheel: false,
      disableDoubleClickZoom: true,
      draggable: !locked,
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
    listen("bounds_changed", hooks.draw);
    // dragend only means the finger lifted. Momentum and pinch zoom may
    // still move the map. Publish the final center before enabling confirm.
    listen("dragstart", beginMotion);
    listen("center_changed", beginMotion);
    listen("zoom_changed", beginMotion);
    listen("idle", () => {
      if (ready && map) {
        const view = read();
        if (!validPoint(view.center) || !Number.isFinite(view.zoom)) return;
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

  // NAVER offsets are relative to its movable overlay pane. Our pins and
  // pointer coordinates are relative to the stationary map container.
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

  return {
    set,
    stop,
    resize,
    project: (p: MapPoint): Pixel => {
      if (!ready || !map) return { x: NaN, y: NaN };
      const { projection, left, top } = viewport(map);
      const offset = projection.fromCoordToOffset(toCoord(p));
      return { x: offset.x - left, y: offset.y - top };
    },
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
