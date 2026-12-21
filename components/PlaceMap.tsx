"use client";

import { useLocale } from "./Language";
import { placeText, placeCount, placeMessage } from "../lib/placeMessages";
import {
  memo,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import type { Home, Place } from "../lib/model";
import {
  clusterPins,
  demoOffset,
  demoPixel,
  expandCluster,
  focusOffset,
  level,
  MAX_ZOOM,
  MIN_ZOOM,
  observeMapHold,
  sameView,
  validPoint,
  type MapPoint,
  type MapView,
  type Pixel,
} from "../lib/mapGeometry";
import { mountNaver, type MarkerLayout } from "../lib/mapNaver";
import { Face } from "./PlaceEntry";
import { HomeIcon } from "./HomeIcon";
import { useRoom } from "./room";
import { Icon } from "./ui";
import styles from "./PlaceMap.module.css";

type Props = MapView & {
  active?: boolean;
  animate?: boolean;
  homes?: Home[];
  onHome?: (nearbyPlaceIds: string[]) => void;
  onDragStart?: () => void;
  places: Place[];
  selectedId?: string;
  selectedIds?: string[];
  onView: (center: MapPoint, zoom: number, privateView?: boolean) => void;
  onSelect: (place: Place) => void;
  picking?: boolean;
  onPick?: (point: MapPoint) => void;
  scope?: string;
  onVisible?: (ids: string[]) => void;
  onReady?: (ready: boolean) => void;
  onSettledChange?: (settled: boolean) => void;
  locate?: boolean;
  locked?: boolean;
  onLongPress?: (point: MapPoint) => void;
  onLocation?: (point: MapPoint) => void;
  marker?: "temporary" | "search" | "home";
  homePicker?: boolean;
  originalPoint?: MapPoint;
  focusInset?: number;
  newId?: string;
};

const demo =
  process.env.NODE_ENV === "development" &&
  process.env.NEXT_PUBLIC_SAITNAL_MOCK_MAP === "1";
const key = process.env.NEXT_PUBLIC_NAVER_MAP_KEY_ID?.trim();
type Status = "missing" | "auth" | "loading" | "unavailable" | "ready";

// Marker positions change every frame during a pan, the mascot SVG does not.
const PinFace = memo(Face);

type MapApi = ReturnType<typeof mountNaver>;
const pinBoxes = {
  place: { width: 46, height: 48, anchorX: 23, anchorY: 48 },
  location: { width: 18, height: 18, anchorX: 9, anchorY: 9 },
  point: { width: 39, height: 39, anchorX: 19.5, anchorY: 39 * 0.94 },
  previous: { width: 32, height: 32, anchorX: 16, anchorY: 32 * 0.94 },
} satisfies Record<string, MarkerLayout>;

// NAVER owns geographic placement and hit testing. React owns the artwork
// inside a stable HTML icon. Only the offline demo positions it with CSS.
function GeoPin({
  api,
  at,
  pixel,
  kind,
  order,
  choose,
  children,
}: {
  api: MapApi | null;
  at: MapPoint;
  pixel: Pixel;
  kind: keyof typeof pinBoxes;
  order: number;
  choose?: () => void;
  children: ReactNode;
}) {
  const box = pinBoxes[kind];
  const [element] = useState(() =>
    demo ? null : document.createElement("div"),
  );
  const action = useRef(choose);
  const marker = useRef<ReturnType<MapApi["marker"]>>(undefined);
  const interactive = !!choose;
  const { lat, lng } = at;
  useLayoutEffect(() => {
    action.current = choose;
  }, [choose]);
  useLayoutEffect(() => {
    if (!api || !element) return;
    element.style.width = box.width + "px";
    element.style.height = box.height + "px";
    element.style.position = "relative";
    element.style.pointerEvents = interactive ? "auto" : "none";
    return () => {
      marker.current?.detach();
      marker.current = undefined;
    };
  }, [api, element, box, interactive]);
  useLayoutEffect(() => {
    if (!api || !element) return;
    const point = { lat, lng };
    if (marker.current) marker.current.update(point, order);
    else
      marker.current = api.marker(
        element,
        box,
        point,
        order,
        interactive ? () => action.current?.() : undefined,
      );
  }, [api, element, box, interactive, lat, lng, order]);

  if (element) return createPortal(children, element);
  return (
    <div
      style={{
        position: "absolute",
        width: box.width,
        height: box.height,
        left: pixel.x - box.anchorX,
        top: pixel.y - box.anchorY,
        zIndex: order,
        pointerEvents: interactive ? "auto" : "none",
      }}
    >
      {children}
    </div>
  );
}

export const categoryIcons = {
  맛집: "M4 3v6q3 4 6 0V3M7 3v18M19 3q-5 4-5 10h5m0-10v18",
  카페: "M3 7h14v6a7 7 0 0 1-14 0zM17 8h2a3 3 0 0 1 0 6h-2M7 2v2m5-2v2",
  디저트: "M3 21V11l13-6 5 6v10zM3 11h18M3 16h18M11 7l-1-4",
  술집: "M4 4h16l-8 10zM12 14v6M8 20h8M8 9h8",
  기타: "M4 12h1m6 0h2m6 0h1",
};

export function PlaceMap(props: Props) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const {
    center,
    zoom,
    places,
    homes,
    selectedId,
    selectedIds,
    locate = true,
    picking,
    locked = false,
    originalPoint,
    marker,
    focusInset,
    newId,
  } = props;
  const { space, uid } = useRoom();
  const ownHomeDog =
    (props.homePicker || marker === "home") &&
    space.members.find((member) => member.user_id === uid)?.slot === 1;
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<MapApi | null>(null);
  const [status, setStatus] = useState<Status>(
    demo ? "ready" : key ? "loading" : "missing",
  );
  const [attempt, retry] = useState(0);
  const [size, resize] = useState({ width: 0, height: 0 });
  const [activated, activate] = useState(false);
  const [frame, redraw] = useState(0);
  const [group, showGroup] = useState<string[]>([]);
  const [notice, notify] = useState("");
  const [finding, setFinding] = useState(false);
  const [myLocation, setMyLocation] = useState<MapPoint | null>(null);
  const [moving, setMoving] = useState(false);
  const movingNow = useRef(false);
  const hold = useRef<(() => void) | null>(null);
  const didHold = useRef(false);
  const release = useRef<AbortController | null>(null);
  const request = useRef(0);
  const [draft, preview] = useState<MapView | null>(null);
  const view = draft ?? { center, zoom };
  const active = props.active !== false;
  const ready =
    active && status === "ready" && size.width > 0 && size.height > 0;
  const latest = useRef(props);
  latest.current = props;

  function cancelHold() {
    hold.current?.();
    hold.current = null;
  }

  // getCurrentPosition cannot be aborted. Invalidate both success and
  // error callbacks as soon as the user makes a newer selection.
  function cancelLocation() {
    request.current++;
    setFinding(false);
  }

  function motion(value: boolean) {
    if (movingNow.current === value) return;
    movingNow.current = value;
    if (value) {
      cancelHold();
      cancelLocation();
    }
    setMoving(value);
    if (latest.current.active !== false)
      latest.current.onSettledChange?.(!value);
  }

  useLayoutEffect(() => {
    cancelLocation();
  }, [active, center.lat, center.lng, zoom, picking, locked, selectedId]);

  useLayoutEffect(() => {
    latest.current.onSettledChange?.(ready && !movingNow.current);
    return () => latest.current.onSettledChange?.(false);
  }, [ready]);

  function startHold(event: PointerEvent<HTMLDivElement>) {
    cancelHold();
    cancelLocation();
    didHold.current = false;
    if (
      !ready ||
      movingNow.current ||
      locked ||
      picking ||
      !props.onLongPress ||
      !event.isPrimary ||
      event.button !== 0 ||
      !(event.target instanceof Element) ||
      event.target.closest("button,a,[role=button]") ||
      !event.target.closest(`.${styles.map},.${styles.demo}`)
    )
      return;
    const { clientX, clientY } = event;
    hold.current = observeMapHold(document, event, () => {
      hold.current = null;
      const p = latest.current;
      const rect = host.current?.getBoundingClientRect();
      if (
        !rect ||
        document.hidden ||
        !p.onLongPress ||
        !rect.width ||
        !rect.height
      )
        return;
      const x = clientX - rect.left,
        y = clientY - rect.top;
      if (x < 0 || y < 0 || x > rect.width || y > rect.height - 26) return;
      const point = demo
        ? demoOffset(p, x - rect.width / 2, y - rect.height / 2)
        : api.current?.unproject({ x, y });
      if (!point || !validPoint(point)) return;
      didHold.current = true;
      // Recentering can put a different marker or a sheet button under the
      // finger. Ignore the compatibility click from this hold only. A fresh
      // pointerdown always starts a new gesture, even outside the map.
      const controller = new AbortController();
      release.current = controller;
      const options = { capture: true, signal: controller.signal };
      window.addEventListener("pointerdown", () => controller.abort(), options);
      window.addEventListener(
        "click",
        (click) => {
          controller.abort();
          if (
            click.detail === 0 ||
            Math.hypot(click.clientX - clientX, click.clientY - clientY) > 24
          )
            return;
          click.preventDefault();
          click.stopImmediatePropagation();
        },
        options,
      );
      showGroup([]);
      p.onLongPress(point);
      navigator.vibrate?.(10);
    });
  }

  useEffect(() => {
    const element = host.current!;
    const measure = () => {
      const width = element.clientWidth,
        height = element.clientHeight;
      resize((s) =>
        s.width === width && s.height === height ? s : { width, height },
      );
      if (
        width &&
        height &&
        !document.hidden &&
        latest.current.active !== false
      )
        api.current?.resize();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    const clearPosition = () => {
      cancelHold();
      cancelLocation();
      setMyLocation(null);
      if (demo) {
        preview(null);
        motion(false);
      }
    };
    const resume = () => (document.hidden ? clearPosition() : measure());
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("pagehide", clearPosition);
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("pagehide", clearPosition);
      cancelHold();
      release.current?.abort();
      request.current++;
    };
  }, []);

  useEffect(() => {
    // The list may be the first view. Wait for a visible host, then reuse
    // this instance when returning to the map rather than loading it again.
    if (!demo && key && active && size.width && size.height) activate(true);
  }, [active, size]);

  useEffect(() => {
    // An overlay may toggle interactivity without a ResizeObserver event.
    if (active) api.current?.resize();
  }, [active]);

  useEffect(() => {
    if (!key || demo || !activated) return;
    setStatus("loading");
    let raf = 0;
    let lastDraw = 0;
    const draw = () => {
      if (!raf && latest.current.active !== false && !document.hidden)
        raf = requestAnimationFrame((time) => {
          raf = 0;
          lastDraw = time;
          if (!document.hidden && latest.current.active !== false)
            redraw((f) => f + 1);
        });
    };
    const map = mountNaver(
      host.current!,
      key,
      latest.current,
      {
        active: () => latest.current.active !== false,
        ready: () => {
          setStatus("ready");
          draw();
        },
        failed: (reason) => {
          movingNow.current = false;
          setMoving(false);
          setStatus(reason === "auth" ? "auth" : "unavailable");
        },
        draw: () => {
          // The SDK moves every attached marker. Only replenish the buffer
          // occasionally on long pans instead of redrawing all SVGs per frame.
          if (!movingNow.current || performance.now() - lastDraw >= 100) draw();
        },
        moving: motion,
        dragStart: () => latest.current.onDragStart?.(),
        idle: (value) => {
          const p = latest.current;
          // A gesture may settle in the background. Keep the picker in sync
          // even if no further SDK event is sent when the app becomes visible.
          if (p.active !== false && !sameView(value, p)) {
            showGroup([]);
            p.onView(value.center, value.zoom);
          }
          draw();
        },
        click: (point) => {
          const p = latest.current;
          if (didHold.current || p.active === false || document.hidden) return;
          showGroup([]);
          if (p.picking) {
            p.onPick?.(point);
            p.onView(point, p.zoom);
          }
        },
      },
      locked,
    );
    api.current = map;
    return () => {
      map.stop();
      api.current = null;
      movingNow.current = false;
      cancelAnimationFrame(raf);
    };
  }, [attempt, locked, activated]);

  useEffect(() => {
    cancelHold();
    if (active)
      api.current?.set(
        { center: { lat: center.lat, lng: center.lng }, zoom },
        latest.current.animate,
      );
    else {
      if (demo) motion(false);
      setMyLocation(null);
      notify("");
      preview(null);
    }
    showGroup([]);
  }, [active, center.lat, center.lng, zoom, picking, locked]);

  useEffect(() => {
    latest.current.onReady?.(ready);
    return () => latest.current.onReady?.(false);
  }, [ready]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(""), 4800);
    return () => clearTimeout(timer);
  }, [notice]);

  const { pins, houses, here, original, visible } = useMemo(() => {
    if (!ready)
      return {
        visible: undefined,
        pins: [],
        houses: [],
        here: null,
        original: null,
      };
    const native = api.current?.projector();
    let origin: Pixel | undefined;
    const project = (point: MapPoint) => {
      if (native) return native(point);
      origin ??= demoPixel(view.center, view.zoom);
      const pos = demoPixel(point, view.zoom);
      return {
        x: size.width / 2 + pos.x - origin.x,
        y: size.height / 2 + pos.y - origin.y,
      };
    };
    return {
      // Use the same live projection as the markers. Buffered markers aren't in view.
      visible:
        props.onVisible && !moving
          ? places
              .filter((p) => {
                if (!validPoint(p)) return false;
                const { x, y } = project(p);
                return (
                  x >= 0 && y >= 0 && x <= size.width && y <= size.height - 26
                );
              })
              .map((p) => p.id)
          : undefined,
      pins: clusterPins(
        places,
        project,
        size.width,
        size.height - 26,
        selectedId,
        native ? Math.min(size.width, size.height) / 3 : 0,
      ),
      here: myLocation && project(myLocation),
      houses: (homes ?? []).filter(validPoint).map((home) => ({
        home,
        ...project(home),
      })),
      original: originalPoint && project(originalPoint),
    };
  }, [
    ready,
    places,
    props.onVisible,
    moving,
    homes,
    size,
    frame,
    selectedId,
    myLocation,
    originalPoint,
    view.center.lat,
    view.center.lng,
    view.zoom,
  ]);

  useLayoutEffect(() => {
    if (visible) latest.current.onVisible?.(visible);
  }, [visible]);
  useLayoutEffect(() => {
    cancelLocation();
    cancelHold();
    preview(null);
    showGroup([]);
    notify("");
  }, [props.scope]);

  const focused = selectedId
    ? places.find((p) => p.id === selectedId)
    : undefined;
  const lat = focused?.lat,
    lng = focused?.lng;
  useEffect(() => {
    if (!ready || picking || focusInset == null || lat == null || lng == null)
      return;
    // Only refocus on a new selection or size change. Manual pans must
    // stay where the user left them while the card is open.
    const frame = requestAnimationFrame(() => {
      const rect = host.current?.getBoundingClientRect();
      if (!rect || document.hidden || !rect.width || !rect.height) return;
      const offset = focusOffset(rect, window.innerHeight, focusInset);
      const target = { lat, lng };
      if (offset == null || !validPoint(target)) return;
      const p = latest.current;
      let adjusted = target;
      if (offset && demo) {
        adjusted = demoOffset({ center: target, zoom: p.zoom }, 0, offset);
      } else if (offset && api.current) {
        const { x, y } = api.current.project(target);
        adjusted = api.current.unproject({ x, y: y + offset }) ?? target;
      }
      if (!sameView({ center: adjusted, zoom: p.zoom }, p))
        p.onView(adjusted, p.zoom);
    });
    return () => cancelAnimationFrame(frame);
  }, [ready, picking, selectedId, lat, lng, focusInset, size]);

  const owner = (p: Place) =>
    space.members.find((m) => m.user_id === p.author_id);
  const dog = (p: Place) => owner(p)?.slot === 1;
  const highlighted = (p: Place) =>
    selectedId === p.id || !!selectedIds?.includes(p.id);
  const grouped = group.length
    ? places.filter((p) => group.includes(p.id))
    : [];
  function changeZoom(delta: number) {
    const live = api.current?.currentView() ?? view;
    move({ center: live.center, zoom: live.zoom + delta });
  }
  function move(value: MapView) {
    cancelLocation();
    showGroup([]);
    props.onView(value.center, level(value.zoom));
  }
  function choose(p: Place) {
    showGroup([]);
    if (picking && validPoint(p)) {
      const point = { lat: p.lat, lng: p.lng };
      props.onPick?.(point);
      move({ center: point, zoom });
    } else if (!picking) props.onSelect(p);
  }
  function findMe() {
    if (finding) return;
    if (!navigator.geolocation)
      return notify(
        "이 기기에서 위치를 확인할 수 없어요. 지도를 직접 옮겨 주세요.",
      );
    const id = ++request.current;
    setFinding(true);
    notify("");
    const failed = (error?: GeolocationPositionError) => {
      if (id !== request.current) return;
      setFinding(false);
      notify(
        error?.code === 1
          ? "위치 권한이 꺼져 있어요. 지도를 직접 옮겨 주세요."
          : "현재 위치를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.",
      );
    };
    const found = ({ coords }: GeolocationPosition) => {
      if (id !== request.current) return;
      setFinding(false);
      const point = { lat: coords.latitude, lng: coords.longitude };
      if (!validPoint(point)) return notify("현재 위치를 확인할 수 없어요.");
      showGroup([]);
      setMyLocation(point);
      latest.current.onLocation?.(point);
      latest.current.onView(point, 16, true);
    };
    try {
      navigator.geolocation.getCurrentPosition(found, failed, {
        enableHighAccuracy: false,
        maximumAge: 60000,
        timeout: 10000,
      });
    } catch {
      failed();
    }
  }

  return (
    <div
      className={styles.root}
      data-locked={locked}
      onPointerDownCapture={startHold}
      onContextMenu={(event) => {
        if (
          props.onLongPress &&
          event.target instanceof Element &&
          !event.target.closest("a,button,input")
        )
          event.preventDefault();
      }}
      role="region"
      aria-label={
        locked
          ? tr("장소 위치 미리보기")
          : picking
            ? tr("위치 선택 지도")
            : marker === "home"
              ? tr("집 위치 확인 지도")
              : tr("저장한 장소 지도")
      }
    >
      <div className={styles.map} ref={host} />
      {demo && (
        <DemoMap
          view={view}
          onDragStart={props.onDragStart}
          preview={(next) => {
            motion(!!next);
            preview(next);
          }}
          move={move}
          onTap={(point) => {
            if (didHold.current) return;
            showGroup([]);
            if (picking) {
              props.onPick?.(point);
              move({ center: point, zoom });
            }
          }}
        />
      )}
      {!ready ? (
        <div className={styles.fallback} role="status" data-status={status}>
          <Icon name="date" size={28} />
          <strong>
            {status === "missing"
              ? tr("지도 연결이 필요해요")
              : status === "auth"
                ? tr("네이버 지도 인증에 실패했어요")
                : status === "unavailable"
                  ? tr("지도를 불러오지 못했어요")
                  : tr("지도를 불러오고 있어요…")}
          </strong>
          {(status === "missing" || status === "auth") && (
            <small>
              {tr("네이버 지도 키와 등록 주소를 확인해 주세요.")}
              <br />
              {tr("목록에서 장소를 보거나 직접 입력할 수 있어요.")}
            </small>
          )}
          {status === "unavailable" && (
            <small>
              {tr(
                "인터넷 연결을 확인해 주세요. 목록과 직접 입력은 계속 이용할 수 있어요.",
              )}
            </small>
          )}
          {(status === "unavailable" || status === "auth") && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setStatus("loading");
                retry((n) => n + 1);
              }}
            >
              {tr("지도 다시 불러오기")}
            </button>
          )}
        </div>
      ) : (
        <>
          {myLocation && here && (
            <GeoPin
              api={api.current}
              at={myLocation}
              pixel={here}
              kind="location"
              order={0}
            >
              <span
                role="img"
                aria-label={tr("내 현재 위치")}
                className={styles.myLocation}
              />
            </GeoPin>
          )}
          {pins.map(({ x, y, items, buffered }) => {
            const first = items[0];
            if (!validPoint(first)) return null;
            const count = items.length;
            const selected = items.some(highlighted);
            const expanded = count > 1 ? expandCluster(items, zoom) : null;
            const isDog = dog(first);
            const mixed =
              count > 1 &&
              selectedId !== first.id &&
              items.some((p) => isDog !== dog(p));
            const label =
              count > 1
                ? t(
                    "가까운 장소 " + count + (expanded ? "곳 확대" : "곳 보기"),
                    (expanded ? "Приблизить " : "Показать ") +
                      placeCount(count) +
                      " рядом",
                  )
                : first.name +
                  " · " +
                  owner(first)?.nickname +
                  " · " +
                  tr(first.category) +
                  (first.revisit
                    ? " " + tr("· 또 가고 싶어요")
                    : first.visited_on
                      ? " " + tr("· 다녀왔어요")
                      : "");
            function openPin() {
              if (count === 1) choose(first);
              else if (expanded) move(expanded);
              else showGroup(items.map((p) => p.id));
            }
            return (
              <GeoPin
                key={first.id}
                api={api.current}
                at={first}
                pixel={{ x, y }}
                kind="place"
                order={selected ? 3 : 1}
                choose={() => {
                  if (!didHold.current) openPin();
                }}
              >
                <button
                  type="button"
                  tabIndex={buffered ? -1 : undefined}
                  aria-hidden={buffered}
                  aria-label={label}
                  title={label}
                  aria-pressed={
                    selectedIds && count === 1 ? selected : undefined
                  }
                  className={styles.pin}
                  data-visit={first.visited_on ? "visited" : "wish"}
                  data-owner={mixed ? "both" : isDog ? "dog" : "bunny"}
                  data-selected={selected}
                  data-new={
                    !!newId && items.some((place) => place.id === newId)
                  }
                  onClick={(event) => {
                    // Pointer taps go through Marker.click. A keyboard or
                    // assistive activation has no corresponding SDK tap.
                    if (demo || event.detail === 0) openPin();
                  }}
                >
                  <span className={styles.drop}>
                    <PinFace dog={isDog} />
                    {mixed && <PinFace dog={!isDog} />}
                  </span>
                  {count > 1 ? (
                    <b className={styles.count}>{count}</b>
                  ) : (
                    <>
                      {(view.zoom >= 13 || selected) && (
                        <span className={styles.category}>
                          <svg
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            strokeWidth="2.4"
                            width="14"
                            height="14"
                            aria-hidden="true"
                          >
                            <path d={categoryIcons[first.category]} />
                          </svg>
                        </span>
                      )}
                      <span
                        key={first.revisit ? "star" : "check"}
                        className={styles.visit}
                        data-revisit={first.revisit}
                      >
                        {!first.visited_on ? (
                          "♥"
                        ) : first.revisit ? (
                          "★"
                        ) : (
                          <Icon name="check" size={12} />
                        )}
                      </span>
                    </>
                  )}
                  {selectedId === first.id && !picking && (
                    <span
                      className={styles.name}
                      data-above={y > size.height - 60}
                    >
                      {first.name}
                    </span>
                  )}
                </button>
              </GeoPin>
            );
          })}
          {houses.map(({ home, x, y }, index) => {
            const member = space.members.find(
              (m) => m.user_id === home.user_id,
            );
            if (!member || !Number.isFinite(x) || !Number.isFinite(y))
              return null;
            const hidden =
              x < 0 || y < 0 || x > size.width || y > size.height - 26;
            // Keep exact anchors. A tap on the house can also open the
            // places beneath it, including every member of a place cluster.
            const overlaps = (p: Pixel) =>
              Math.abs(p.x - x) < pinBoxes.place.width &&
              Math.abs(p.y - y) < pinBoxes.place.height;
            const nearby = pins.filter(overlaps).flatMap((pin) => pin.items);
            const count = houses.filter(overlaps).length + nearby.length;
            const open = () => props.onHome?.(nearby.map((p) => p.id));
            return (
              <GeoPin
                key={"home-" + home.user_id}
                api={api.current}
                at={home}
                pixel={{ x, y }}
                kind="place"
                order={2}
                choose={() => {
                  if (!didHold.current) open();
                }}
              >
                <button
                  type="button"
                  className={styles.pin}
                  aria-label={
                    t(member.nickname + "의 집", "Дом · " + member.nickname) +
                    (count > 1
                      ? t(
                          " · 가까운 핀 " + count + "개",
                          " · Меток рядом — " + count,
                        )
                      : "")
                  }
                  aria-haspopup="dialog"
                  data-home={member.slot === 1 ? "dog" : "bunny"}
                  aria-hidden={hidden}
                  tabIndex={hidden ? -1 : undefined}
                  onClick={(event) => {
                    if (demo || event.detail === 0) open();
                  }}
                >
                  <HomeIcon dog={member.slot === 1} />
                  {count > 1 && !houses.slice(index + 1).some(overlaps) && (
                    <b className={styles.count}>{count}</b>
                  )}
                </button>
              </GeoPin>
            );
          })}
          {originalPoint && original && marker === "home" && (
            <GeoPin
              api={api.current}
              at={originalPoint}
              pixel={original}
              kind="place"
              order={4}
            >
              <div
                data-marker="home"
                role="img"
                aria-label={tr("선택한 집 위치")}
              >
                <HomeIcon dog={ownHomeDog} />
              </div>
            </GeoPin>
          )}
          {originalPoint && original && marker !== "home" && (
            <GeoPin
              api={api.current}
              at={originalPoint}
              pixel={original}
              kind={marker ? "point" : "previous"}
              order={marker === "temporary" ? 4 : 2}
            >
              <div
                className={styles.center}
                style={{ top: "94%" }}
                data-marker={marker ?? "previous"}
                role="img"
                aria-label={
                  marker === "temporary"
                    ? tr("임시 위치")
                    : marker === "search"
                      ? tr("검색한 위치")
                      : tr("기존 위치")
                }
              >
                <Icon name="date" size={marker ? 39 : 32} />
              </div>
            </GeoPin>
          )}
          {picking && !marker && props.homePicker && (
            <div
              className={styles.homeCenter}
              role="img"
              aria-label={tr("선택할 위치")}
            >
              <HomeIcon dog={ownHomeDog} />
            </div>
          )}
          {picking && !marker && !props.homePicker && (
            <div
              className={styles.center}
              data-moving={moving || !!draft}
              role="img"
              aria-label={tr("선택할 위치")}
            >
              <Icon name="date" size={39} />
            </div>
          )}
          {!locked && (
            <div className={styles.zoom}>
              <button
                type="button"
                aria-label={tr("지도 확대")}
                disabled={zoom >= MAX_ZOOM}
                onClick={() => changeZoom(1)}
              >
                <Icon name="plus" />
              </button>
              <button
                type="button"
                aria-label={tr("지도 축소")}
                disabled={zoom <= MIN_ZOOM}
                onClick={() => changeZoom(-1)}
              >
                <svg width="20" height="20" aria-hidden="true">
                  <path
                    d="M4 10h12"
                    stroke="currentColor"
                    strokeWidth="1.6"
                    strokeLinecap="round"
                  />
                </svg>
              </button>
            </div>
          )}
          {locate && !locked && (
            <button
              type="button"
              aria-label={tr("현재 위치로 이동")}
              className={styles.locate}
              disabled={finding}
              onClick={findMe}
            >
              <svg
                width="22"
                height="22"
                viewBox="0 0 24 24"
                fill="none"
                aria-hidden="true"
                stroke="currentColor"
                strokeWidth="1.8"
              >
                <circle cx="12" cy="12" r="8" />
                <circle cx="12" cy="12" r="3" fill="currentColor" />
                <path d="M12 1v3m0 16v3M1 12h3m16 0h3" strokeLinecap="round" />
              </svg>
            </button>
          )}
          {(notice || finding) && (
            <span className={styles.notice} role="status">
              {finding ? tr("현재 위치 확인 중…") : placeMessage(lang, notice)}
            </span>
          )}
          {grouped.length > 0 && (
            <section
              className={styles.group}
              aria-label={tr("가까운 장소 선택")}
            >
              <div>
                <strong>
                  {t(
                    "가까운 장소 " + grouped.length + "곳",
                    "Рядом — " + placeCount(grouped.length),
                  )}
                </strong>
                <button
                  type="button"
                  aria-label={tr("장소 묶음 닫기")}
                  onClick={() => showGroup([])}
                >
                  <Icon name="close" size={17} />
                </button>
              </div>
              {grouped.map((place) => (
                <button
                  type="button"
                  key={place.id}
                  onClick={() => choose(place)}
                  aria-pressed={selectedIds ? highlighted(place) : undefined}
                >
                  <Face dog={dog(place)} />
                  <strong>{place.name}</strong>
                  <small>{tr(place.category)}</small>
                  <Icon name="right" size={14} />
                </button>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}

type DemoProps = {
  onDragStart?: () => void;
  view: MapView;
  preview: (view: MapView | null) => void;
  move: (view: MapView) => void;
  onTap: (point: MapPoint) => void;
};

// Synthetic local scenery with no providers, addresses, or invented POIs.
function DemoMap({ view, preview, move, onTap, onDragStart }: DemoProps) {
  const tr = placeText(useLocale().lang);
  const id = useId().replace(/:/g, "");
  const points = useRef(new Map<number, Pixel>());
  const initial = useRef({ x: 0, y: 0, spread: 0, view });
  const moved = useRef(false);
  const dragging = useRef(false);
  const last = useRef(view);
  function gestures() {
    const [a, b] = Array.from(points.current.values());
    return b
      ? {
          x: (a.x + b.x) / 2,
          y: (a.y + b.y) / 2,
          spread: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
        }
      : { ...a, spread: 0 };
  }
  function down(e: PointerEvent<HTMLDivElement>) {
    if (e.button !== 0 || points.current.size >= 2) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    points.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (points.current.size === 1) dragging.current = false;
    moved.current = points.current.size > 1;
    initial.current = { ...gestures(), view };
    last.current = view;
  }
  function pan(e: PointerEvent<HTMLDivElement>) {
    if (!points.current.has(e.pointerId)) return;
    points.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const start = initial.current;
    const { x, y, spread } = gestures();
    const dx = start.x - x,
      dy = start.y - y;
    if (!moved.current && Math.hypot(dx, dy) < 5) return;
    if (!dragging.current) onDragStart?.();
    dragging.current = true;
    moved.current = true;
    last.current = {
      center: demoOffset(start.view, dx, dy),
      zoom: level(
        start.view.zoom + (spread ? Math.log2(spread / start.spread) : 0),
      ),
    };
    preview(last.current);
  }
  function end(e: PointerEvent<HTMLDivElement>) {
    if (!points.current.delete(e.pointerId)) return;
    if (points.current.size) {
      initial.current = { ...gestures(), view: last.current };
      return;
    }
    if (moved.current) move(last.current);
    else if (e.type === "pointerup") {
      const rect = e.currentTarget.getBoundingClientRect();
      onTap(
        demoOffset(
          view,
          e.clientX - rect.left - rect.width / 2,
          e.clientY - rect.top - rect.height / 2,
        ),
      );
    }
    preview(null);
  }
  const scale = Math.max(0.63, Math.min(2, 2 ** ((view.zoom - 13) / 6)));
  const origin = demoPixel(view.center, view.zoom);
  const offsetX = (origin.x / scale) % 560;
  const offsetY = (origin.y / scale) % 380;
  return (
    <div
      className={styles.demo}
      onPointerDown={down}
      onPointerMove={pan}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
    >
      <svg width="100%" height="100%" aria-hidden="true">
        <defs>
          <pattern
            id={id + "blocks"}
            width="92"
            height="80"
            patternUnits="userSpaceOnUse"
            patternTransform="rotate(-14)"
          >
            <path fill="#ebeae6" d="M0 0h92v80H0z" />
            <path
              fill="none"
              stroke="#fff"
              strokeWidth="7"
              d="M1 0v80M0 1h92"
            />
            <path
              fill="#dfdedd"
              d="M10 9h29v16H10zM45 10h16v17H45zM67 10h19v27H67zM10 33h15v20H10zM32 33h25v12H32zM10 58h23v15H10zM64 45h22v26H64z"
            />
            <path
              fill="none"
              stroke="#faf9f7"
              strokeWidth="3"
              d="M5 29h56v47M28 30v25h33"
            />
            <path fill="#f6f3ed" d="M38 51h18v22H38zM66 46h19v24H66z" />
          </pattern>
          <pattern
            id={id + "city"}
            width="560"
            height="380"
            patternUnits="userSpaceOnUse"
            patternTransform={
              "scale(" +
              scale +
              ") translate(" +
              -offsetX +
              " " +
              -offsetY +
              ")"
            }
          >
            <path d="M0 0H560V380H0Z" fill={"url(#" + id + "blocks)"} />
            <g fill="#c2e6cc">
              <path d="M28 49Q47 24 82 35L141 87L116 158L56 145L23 92Z" />
              <path d="M393 285L500 260L535 331L453 353Z" />
              <rect
                x="337"
                y="45"
                width="83"
                height="44"
                rx="10"
                transform="rotate(-14 337 45)"
              />
              <path d="M135 281L186 269L205 336L139 351Z" />
            </g>
            <path
              d="M40 63L76 114L127 100M62 83L84 60L117 93L62 125M421 300L465 320L500 287M357 45l6 25l43 -11"
              stroke="#f7faf1"
              strokeWidth="3"
              fill="none"
            />
            <g fill="#9bd4af">
              <circle cx="93" cy="88" r="9" />
              <circle cx="70" cy="67" r="7" />
              <circle cx="112" cy="117" r="10" />
              <circle cx="454" cy="299" r="11" />
              <circle cx="487" cy="316" r="8" />
              <circle cx="370" cy="49" r="8" />
            </g>
            <path
              d="M-1 197C132 197 95 261 224 241S403 131 471 172Q514 197 561 197"
              stroke="#b5e0c9"
              strokeWidth="54"
              fill="none"
            />
            <path
              d="M-1 197C132 197 95 261 224 241S403 131 471 172Q514 197 561 197"
              stroke="#a4d8fb"
              strokeWidth="37"
              fill="none"
            />
            <path
              d="M-1 196C132 196 95 260 224 240S403 130 471 171Q514 196 561 196"
              stroke="#d2efff"
              strokeWidth="2"
              fill="none"
              strokeDasharray="27 18"
            />
            {[
              "M-2 30L85 9Q104 4 131 26L220 98Q252 117 295 104L562 29",
              "M-2 320L76 320L139 298L395 235L503 312Q514 320 562 320",
              "M127 -2L209 332Q222 367 264 366L331 352L333 382",
              "M333 -2L352 119Q355 143 366 168L479 382",
              "M29 38L94 314",
            ].map((d, i) => (
              <g key={d} fill="none">
                <path d={d} stroke="#dedad3" strokeWidth="15" />
                <path d={d} stroke="#fff" strokeWidth="12" />
                {i < 3 && <path d={d} stroke="#ffe4aa" strokeWidth="7" />}
              </g>
            ))}
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={"url(#" + id + "city)"} />
      </svg>
      <span>{tr("개발용 모의 지도")}</span>
    </div>
  );
}
