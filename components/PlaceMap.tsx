"use client";

import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from "react";
import type { Place } from "../lib/model";
import {
  clusterPins,
  demoOffset,
  demoPixel,
  level,
  MAX_ZOOM,
  MIN_ZOOM,
  sameView,
  validPoint,
  type MapPoint,
  type MapView,
  type Pixel,
} from "../lib/mapGeometry";
import { mountNaver } from "../lib/mapNaver";
import { Face } from "./PlaceEntry";
import { useRoom } from "./room";
import { Icon } from "./ui";
import styles from "./PlaceMap.module.css";

type Props = MapView & {
  active?: boolean;
  places: Place[];
  selectedId?: string;
  selectedIds?: string[];
  onView: (center: MapPoint, zoom: number) => void;
  onSelect: (place: Place) => void;
  picking?: boolean;
  onPick?: (point: MapPoint) => void;
  onReady?: (ready: boolean) => void;
  locate?: boolean;
  locked?: boolean;
};

const demo =
  process.env.NODE_ENV === "development" &&
  process.env.NEXT_PUBLIC_SAITNAL_MOCK_MAP === "1";
const key = process.env.NEXT_PUBLIC_NAVER_MAP_KEY_ID?.trim();
type Status = "missing" | "auth" | "loading" | "unavailable" | "ready";

const categoryIcons = {
  맛집: "M4 3v6q3 4 6 0V3M7 3v18M19 3q-5 4-5 10h5m0-10v18",
  카페: "M3 7h14v6a7 7 0 0 1-14 0zM17 8h2a3 3 0 0 1 0 6h-2M7 2v2m5-2v2",
  디저트: "M3 21V11l13-6 5 6v10zM3 11h18M3 16h18M11 7l-1-4",
  술집: "M4 4h16l-8 10zM12 14v6M8 20h8M8 9h8",
  기타: "M4 12h1m6 0h2m6 0h1",
};

export function PlaceMap(props: Props) {
  const {
    center,
    zoom,
    places,
    selectedId,
    selectedIds,
    locate = true,
    picking,
    locked = false,
  } = props;
  const { space } = useRoom();
  const host = useRef<HTMLDivElement>(null);
  const api = useRef<ReturnType<typeof mountNaver> | null>(null);
  const [status, setStatus] = useState<Status>(
    demo ? "ready" : key ? "loading" : "missing",
  );
  const [attempt, retry] = useState(0);
  const [size, resize] = useState({ width: 0, height: 0 });
  const [frame, redraw] = useState(0);
  const [group, showGroup] = useState<string[]>([]);
  const [notice, notify] = useState("");
  const [finding, setFinding] = useState(false);
  const [myLocation, setMyLocation] = useState<MapPoint | null>(null);
  const request = useRef(0);
  const [draft, preview] = useState<MapView | null>(null);
  const view = draft ?? { center, zoom };
  const active = props.active !== false;
  const ready =
    active && status === "ready" && size.width > 0 && size.height > 0;
  const latest = useRef(props);
  latest.current = props;

  useEffect(() => {
    const element = host.current!;
    const measure = () => {
      resize({ width: element.clientWidth, height: element.clientHeight });
      if (element.clientWidth && element.clientHeight) api.current?.resize();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    const clearPosition = () => {
      request.current++;
      setMyLocation(null);
      setFinding(false);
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
      request.current++;
    };
  }, []);

  useEffect(() => {
    if (!key || demo) return;
    let raf = 0;
    const draw = () => {
      if (!raf && latest.current.active !== false && !document.hidden)
        raf = requestAnimationFrame(() => {
          raf = 0;
          redraw((f) => f + 1);
        });
    };
    const map = mountNaver(
      host.current!,
      key,
      latest.current,
      {
        ready: () => {
          setStatus("ready");
          draw();
        },
        failed: (reason) =>
          setStatus(reason === "auth" ? "auth" : "unavailable"),
        draw,
        idle: (value) => {
          const p = latest.current;
          if (p.active !== false && !sameView(value, p)) {
            showGroup([]);
            p.onView(value.center, value.zoom);
          }
          draw();
        },
        click: (point) => {
          const p = latest.current;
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
      cancelAnimationFrame(raf);
    };
  }, [attempt, locked]);

  useEffect(() => {
    if (active)
      api.current?.set({ center: { lat: center.lat, lng: center.lng }, zoom });
    else {
      request.current++;
      setMyLocation(null);
      setFinding(false);
      notify("");
      preview(null);
    }
    showGroup([]);
  }, [active, center.lat, center.lng, zoom, picking]);

  useEffect(() => {
    latest.current.onReady?.(ready);
    return () => latest.current.onReady?.(false);
  }, [ready]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => notify(""), 4800);
    return () => clearTimeout(timer);
  }, [notice]);

  const { pins, here } = useMemo(() => {
    if (!ready) return { pins: [], here: null };
    const origin = demoPixel(view.center, view.zoom);
    const project = (point: MapPoint) => {
      if (api.current) return api.current.project(point);
      const pos = demoPixel(point, view.zoom);
      return {
        x: size.width / 2 + pos.x - origin.x,
        y: size.height / 2 + pos.y - origin.y,
      };
    };
    return {
      pins: clusterPins(
        places,
        project,
        size.width,
        size.height - 26,
        selectedId,
      ),
      here: myLocation && project(myLocation),
    };
  }, [
    ready,
    places,
    size,
    frame,
    selectedId,
    myLocation,
    view.center.lat,
    view.center.lng,
    view.zoom,
  ]);

  const owner = (p: Place) =>
    space.members.find((m) => m.user_id === p.author_id);
  const dog = (p: Place) => owner(p)?.slot === 1;
  const highlighted = (p: Place) =>
    selectedId === p.id || !!selectedIds?.includes(p.id);
  const grouped = group.length
    ? places.filter((p) => group.includes(p.id))
    : [];
  function move(value: MapView) {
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
      latest.current.onView(point, 16);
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
      role="region"
      aria-label={
        locked
          ? "장소 위치 미리보기"
          : picking
            ? "위치 선택 지도"
            : "저장한 장소 지도"
      }
    >
      <div className={styles.map} ref={host} />
      {demo && (
        <DemoMap
          view={view}
          preview={preview}
          move={move}
          onTap={(point) => {
            showGroup([]);
            if (picking) {
              props.onPick?.(point);
              move({ center: point, zoom });
            }
          }}
        />
      )}
      {!ready ? (
        <div className={styles.fallback} role="status">
          <Icon name="date" size={28} />
          <strong>
            {status === "missing"
              ? "지도 연결이 필요해요"
              : status === "auth"
                ? "네이버 지도 인증에 실패했어요"
                : status === "unavailable"
                  ? "지도를 불러오지 못했어요"
                  : "지도를 불러오고 있어요…"}
          </strong>
          {(status === "missing" || status === "auth") && (
            <small>
              네이버 지도 키와 등록 주소를 확인해 주세요.
              <br />
              장소 목록은 계속 볼 수 있어요.
            </small>
          )}
          {status === "unavailable" && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                setStatus("loading");
                retry((n) => n + 1);
              }}
            >
              지도 다시 불러오기
            </button>
          )}
        </div>
      ) : (
        <>
          {here && here.y <= size.height - 26 && (
            <span
              role="img"
              aria-label="내 현재 위치"
              className={styles.myLocation}
              style={{ left: here.x, top: here.y }}
            />
          )}
          {pins.map(({ x, y, items }) => {
            const first = items[0];
            const count = items.length;
            const selected = items.some(highlighted);
            const mixed = count > 1 && items.some((p) => dog(first) !== dog(p));
            const label =
              count > 1
                ? "가까운 장소 " + count + "곳 보기"
                : first.name +
                  " · " +
                  owner(first)?.nickname +
                  " · " +
                  first.category +
                  (first.revisit
                    ? " · 또 가고 싶어요"
                    : first.visited_on
                      ? " · 다녀왔어요"
                      : "");
            return (
              <button
                key={first.id}
                type="button"
                aria-label={label}
                title={label}
                aria-pressed={selectedIds && count === 1 ? selected : undefined}
                className={styles.pin}
                data-owner={mixed ? "both" : dog(first) ? "dog" : "bunny"}
                data-selected={selected}
                style={{ left: x, top: y }}
                onClick={() =>
                  count === 1
                    ? choose(first)
                    : showGroup(items.map((p) => p.id))
                }
              >
                <span className={styles.drop}>
                  <Face dog={dog(first)} />
                  {mixed && <Face dog={!dog(first)} />}
                </span>
                {count > 1 ? (
                  <b className={styles.count}>{count}</b>
                ) : (
                  <>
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
                    {(first.revisit || first.visited_on) && (
                      <span
                        className={styles.visit}
                        data-revisit={first.revisit}
                      >
                        {first.revisit ? "★" : <Icon name="check" size={12} />}
                      </span>
                    )}
                  </>
                )}
                {selectedId === first.id && !picking && (
                  <span className={styles.name}>{first.name}</span>
                )}
              </button>
            );
          })}
          {picking && (
            <div className={styles.center} aria-hidden="true">
              <Icon name="date" size={39} />
            </div>
          )}
          {!locked && (
            <div className={styles.zoom}>
              <button
                type="button"
                aria-label="지도 확대"
                disabled={zoom >= MAX_ZOOM}
                onClick={() => move({ center, zoom: zoom + 1 })}
              >
                <Icon name="plus" />
              </button>
              <button
                type="button"
                aria-label="지도 축소"
                disabled={zoom <= MIN_ZOOM}
                onClick={() => move({ center, zoom: zoom - 1 })}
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
              aria-label="현재 위치로 이동"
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
              {finding ? "현재 위치 확인 중…" : notice}
            </span>
          )}
          {grouped.length > 0 && (
            <section className={styles.group} aria-label="가까운 장소 선택">
              <div>
                <strong>가까운 장소 {grouped.length}곳</strong>
                <button
                  type="button"
                  aria-label="장소 묶음 닫기"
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
                  <small>{place.category}</small>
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
  view: MapView;
  preview: (view: MapView | null) => void;
  move: (view: MapView) => void;
  onTap: (point: MapPoint) => void;
};

// Synthetic local scenery with no providers, addresses, or invented POIs.
function DemoMap({ view, preview, move, onTap }: DemoProps) {
  const id = useId().replace(/:/g, "");
  const points = useRef(new Map<number, Pixel>());
  const initial = useRef({ x: 0, y: 0, spread: 0, view });
  const moved = useRef(false);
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
    if (!moved.current && Math.hypot(dx, dy) < 4) return;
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
    preview(null);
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
      <span>개발용 모의 지도</span>
    </div>
  );
}
