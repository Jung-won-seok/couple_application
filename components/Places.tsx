"use client";
import { useLocale } from "./Language";
import { placeText, placeCount, placeMessage } from "../lib/placeMessages";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useState,
  useMemo,
  useRef,
} from "react";
import { placeCategories, type Home, type Place } from "../lib/model";
import {
  mapTab,
  type MapTab,
  emptyFilters,
  filterPlaces,
  fitPlaces,
  located,
  ratingsFor,
  sortPlaces,
  savedPlaceCounts,
  selectPlaceCategory,
  placeSorts,
  distanceMetres,
  type PlaceSort,
  type Point,
  type Filters,
  type Viewport,
} from "../lib/places";
import { lookupPinAddress } from "../lib/mapNaver";
import { archivedPlaces, restorePlace } from "../lib/placeActions";
import { photosForPlace, plansForPlace } from "../lib/placeLinks";
import { useSignedUrl } from "./useSignedUrl";
import { message } from "../lib/db";
import { naverSearch } from "../lib/naver";
import { useRoom } from "./room";
import { usePlaceBoards, type Board } from "./usePlaceBoards";
import { Dialog, Icon, Notice, useAction } from "./ui";
import { PlaceMap, categoryIcons } from "./PlaceMap";
import { HomeSheet } from "./HomeSheet";
import { Face } from "./PlaceEntry";
import { PlaceDetail } from "./PlaceDetail";
import { PlaceEditor } from "./PlaceEditor";
import { PlaceSearch } from "./PlaceSearch";
import { PlacePlan } from "./PlacePlan";
import css from "./Places.module.css";

const shapes = {
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0M15 15l6 6",
  expand: "M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5",
  list: "M8 6h13M8 12h13M8 18h13M3 6h.5M3 12h.5M3 18h.5",
  map: "M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2zM9 3v15M15 6v15",
  link: "M9 14l6-6M8 10l-3 3a4.2 4.2 0 0 0 6 6l3-3m-4-8 3-3a4.2 4.2 0 0 1 6 6l-3 3",
  pen: "M4 16 16 4q2-2 4 0t0 4L8 20l-5 1zM14 6l4 4",
  pin: "M20 10q0 5-8 12Q4 15 4 10a8 8 0 1 1 16 0M15 10a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  ...categoryIcons,
};
function SymbolIcon({
  name,
  size = 20,
}: {
  name: keyof typeof shapes;
  size?: number;
}) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.9}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={shapes[name]} />
    </svg>
  );
}
const methods = [
  [
    "link",
    "link",
    "네이버지도 공유 링크로 등록",
    "링크나 공유 글을 붙여넣고 위치를 확인해요",
  ],
  ["pin", "pin", "지도에서 핀 찍기", "지도에서 원하는 곳을 길게 눌러도 돼요"],
  ["direct", "pen", "장소 직접 입력", "위치를 몰라도 이름으로 먼저 저장해요"],
] as const;

function FilterDialog({
  list,
  visited,
  rows,
  photos,
  value,
  query,
  apply,
  close,
}: {
  list: boolean;
  visited: boolean;
  rows: Place[];
  photos: ReadonlySet<string>;
  value: Filters;
  query: string;
  apply: (v: Filters) => void;
  close: () => void;
}) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space } = useRoom();
  const [f, set] = useState(value);
  const n = filterPlaces(rows, query, f, photos).length;
  function options<T extends keyof Filters>(
    label: string,
    key: T,
    values: [NonNullable<Filters[T]>, string][],
  ) {
    return (
      <div role="group" aria-label={label}>
        <h3>{label}</h3>
        <div className={css.options}>
          {values.map(([v, text]) => (
            <button
              key={String(v)}
              aria-pressed={f[key] === v}
              onClick={() => set({ ...f, [key]: v })}
            >
              {text}
            </button>
          ))}
        </div>
      </div>
    );
  }
  return (
    <Dialog onClose={close} title={tr("맛집 필터")}>
      <div className="stack">
        {visited && (
          <div className={css.options}>
            <button
              aria-pressed={f.visit === "또 가고 싶어요"}
              onClick={() =>
                set({
                  ...f,
                  visit: f.visit === "전체" ? "또 가고 싶어요" : "전체",
                })
              }
            >
              ★ {t("또 가고 싶은 곳", "Хотим вернуться")}
            </button>
            <button
              aria-pressed={!!f.photos}
              onClick={() => set({ ...f, photos: !f.photos })}
            >
              {t("사진이 있는 장소", "С фотографиями")}
            </button>
          </div>
        )}
        {options(tr("저장한 사람"), "author", [
          ["", tr("전체")],
          ...space.members.map((m): [string, string] => [
            m.user_id,
            m.nickname,
          ]),
        ])}
        {!list &&
          options(
            tr("카테고리"),
            "category",
            (["전체", ...placeCategories] as const).map((v) => [v, tr(v)]),
          )}
        <div className={css.apply}>
          <button
            className="secondary"
            onClick={() =>
              set(
                list
                  ? { ...emptyFilters, category: value.category }
                  : emptyFilters,
              )
            }
          >
            {tr("초기화")}
          </button>
          <button className="primary" onClick={() => apply(f)}>
            {t(n + "곳 보기", "Показать " + placeCount(n))}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function Archive({ close }: { close: () => void }) {
  const tr = placeText(useLocale().lang);
  const { notify, refresh } = useRoom();
  const [rows, set] = useState<Place[]>();
  const [attempt, retry] = useState(0);
  const [failure, fail] = useState("");
  const action = useAction();
  useEffect(() => {
    let alive = true;
    fail("");
    archivedPlaces()
      .then((data) => {
        if (alive) set(data);
      })
      .catch((e) => {
        if (alive) fail(message(e));
      });
    return () => {
      alive = false;
    };
  }, [attempt]);
  return (
    <Dialog
      title={tr("내가 삭제한 장소")}
      onClose={() => {
        if (!action.busy) close();
      }}
    >
      <div className="stack">
        <p className={css.hint}>
          {rows?.length
            ? tr("장소를 복구하면 두 사람의 후기도 함께 돌아와요.")
            : rows
              ? tr("삭제한 장소가 없어요.")
              : failure
                ? ""
                : tr("불러오는 중…")}
        </p>
        <Notice text={failure || action.error} />
        {(failure || action.error) && (
          <button className="secondary" onClick={() => retry((a) => a + 1)}>
            {tr("새로 불러오기")}
          </button>
        )}
        {rows?.map((p) => (
          <button
            className={css.row}
            disabled={action.busy}
            key={p.id}
            onClick={() =>
              action.run(async () => {
                await restorePlace(p);
                await refresh();
                notify(tr("장소를 복구했어요."));
                close();
              })
            }
          >
            <span className={css.info}>
              <strong>{p.name}</strong>
              <small>{p.address || tr(p.category)}</small>
            </span>
            <b>{tr("복구")}</b>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function Undo({ place, dismiss }: { place: Place; dismiss: () => void }) {
  const { lang, translate } = useLocale();
  const tr = placeText(lang);
  const { refresh, notify } = useRoom();
  const { busy, error, run } = useAction();
  const [paused, pause] = useState(false);
  useEffect(() => {
    if (busy || paused || error) return;
    const timer = setTimeout(dismiss, 8000);
    return () => clearTimeout(timer);
  }, [busy, paused, error, dismiss]);
  return (
    <div
      className={css.undo}
      role="status"
      onFocus={() => pause(true)}
      onBlur={() => pause(false)}
    >
      <span>{translate(error) || place.name + " " + tr("삭제됨")}</span>
      <button
        disabled={busy}
        onClick={() =>
          run(async () => {
            await restorePlace(place);
            await refresh();
            dismiss();
            notify(tr("장소와 후기를 복구했어요."));
          })
        }
      >
        {busy ? tr("복구 중…") : tr("실행 취소")}
      </button>
      <button aria-label={tr("알림 닫기")} disabled={busy} onClick={dismiss}>
        <Icon name="close" size={17} />
      </button>
    </div>
  );
}

function PlaceThumbnail({
  path,
  category,
  count,
}: {
  path: string | null;
  category: Place["category"];
  count: number;
}) {
  const { t } = useLocale();
  const root = useRef<HTMLSpanElement>(null);
  const [visible, setVisible] = useState(false);
  const [broken, setBroken] = useState("");
  const { url } = useSignedUrl(visible ? path : null);
  useEffect(() => {
    const el = root.current;
    if (!el || !path) return;
    if (!("IntersectionObserver" in window)) {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { rootMargin: "180px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [path]);
  return (
    <span ref={root} className={css.cover} data-category={category}>
      <SymbolIcon name={category} size={30} />
      {url && url !== broken && (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          onError={() => setBroken(url)}
        />
      )}
      {count > 0 && (
        <span className={css.count}>
          <Icon name="album" size={12} />
          <span className="sr-only">
            {t(`사진 ${count}장`, `${count} фото`)}
          </span>
          <span aria-hidden="true">{count}</span>
        </span>
      )}
    </span>
  );
}

function Card({
  place,
  here,
  show,
  locate,
}: {
  place: Place;
  here?: Point;
  show: () => void;
  locate: () => void;
}) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space } = useRoom();
  const member = space.members.find((m) => m.user_id === place.author_id);
  const distance = distanceMetres(place, here);
  const photos = photosForPlace(space, place.id);
  const dates = plansForPlace(space, place.id);
  return (
    <article className={css.card}>
      <button className={css.main} onClick={show}>
        <PlaceThumbnail
          path={photos[0]?.thumbnail_path ?? null}
          count={photos.length}
          category={place.category}
        />
        <span className={css.info}>
          <small className={css.category}>
            {tr(place.category)}
            {Number.isFinite(distance) &&
              " · " +
                (distance < 1000
                  ? Math.round(distance) + t("m", " м")
                  : t(
                      (distance / 1000).toFixed(1) + "km",
                      (distance / 1000).toFixed(1).replace(".", ",") + " км",
                    ))}
          </small>
          <strong>
            {place.revisit && "★ "}
            {place.name}
          </strong>
          {place.visited_on && <small>{place.visited_on}</small>}
          <small>
            {place.address ||
              (located(place) ? tr("지도에 핀 표시됨") : tr("위치 미지정"))}
          </small>
          {dates.length > 0 && (
            <small className={css.plan}>
              <Icon name="calendar" size={13} />
              <span>{dates[0].title}</span>
              {dates.length > 1 && <b>+{dates.length - 1}</b>}
            </small>
          )}
        </span>
        <span className={member?.slot === 1 ? css.dog : css.bunny}>
          <Face dog={member?.slot === 1} />
          <span className="sr-only">
            {t(
              (member?.nickname ?? "") + " 저장",
              "Автор · " + (member?.nickname ?? ""),
            )}
          </span>
        </span>
      </button>
      <button
        className={css.locate}
        onClick={locate}
        aria-label={
          place.name +
          (located(place) ? " " + tr("지도에서 보기") : " " + tr("위치 지정"))
        }
      >
        <SymbolIcon name={located(place) ? "map" : "pin"} size={18} />
      </button>
    </article>
  );
}

function PinContext({
  point,
  rows,
  privatePoint,
}: {
  point: Point;
  rows: Place[];
  privatePoint: boolean;
}) {
  const { t } = useLocale();
  const [address, setAddress] = useState<string>();
  const [loading, busy] = useState(false);
  const nearby = rows
    .filter((p) => distanceMetres(p, point) <= 250)
    .sort((a, b) => distanceMetres(a, point) - distanceMetres(b, point))
    .slice(0, 3);
  return (
    <section className={css.nearby}>
      {!!nearby.length && (
        <p>
          {t("주변 저장 장소", "Свои места рядом")} ·{" "}
          {nearby.map((p) => p.name).join(", ")}
        </p>
      )}
      {!privatePoint &&
        (address !== undefined ? (
          <p role="status">
            {address ||
              t(
                "주소를 찾지 못했어요. 직접 입력할 수 있어요.",
                "Адрес не найден. Его можно ввести вручную.",
              )}
          </p>
        ) : (
          <button
            className="link"
            disabled={loading}
            onClick={async () => {
              busy(true);
              setAddress(await lookupPinAddress(point));
              busy(false);
            }}
          >
            {loading
              ? t("주소 확인 중…", "Ищем адрес…")
              : t("네이버에서 이 핀의 주소 확인", "Узнать адрес в NAVER")}
          </button>
        ))}
    </section>
  );
}

type Screen =
  | { type: "homes"; nearby: string[] }
  | { type: "detail" | "plan"; id: string; confirmation?: string }
  | {
      type: "edit";
      original?: Place;
      mode: "direct" | "move" | "link" | "pin";
      point?: Point;
    }
  | { type: "add" | "search" | "archive" | "filter" }
  | null;

function samePoint(a: Point, b: Point, tolerance = 0.0000001) {
  return (
    Math.abs(a.lat - b.lat) < tolerance && Math.abs(a.lng - b.lng) < tolerance
  );
}

export function Places({ active }: { active: boolean }) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space, uid, notify } = useRoom();
  const { tab, board, groups, patch, switchTo, showHomes, setShowHomes } =
    usePlaceBoards();
  const { camera, query, list, filters, order, area } = board;
  const rows = groups[tab];
  const visited = tab === "visited";
  const [visible, setVisible] = useState<string[]>([]);
  const [visitId, completed] = useState<string>();
  const [full, expand] = useState(false);
  const [overlay, setOverlay] = useState<Viewport>();
  const grip = useRef<number | undefined>(undefined);
  const setView = (camera: Board["camera"]) => patch({ camera });
  const search = (query: string) => patch({ query, scroll: 0 });
  const setFilters = (filters: Filters) => patch({ filters, scroll: 0 });
  const sort = (order: PlaceSort) => patch({ order });
  const toggle = (list: boolean, area?: string[]) =>
    patch({
      list,
      area,
      scroll:
        area || board.area ? 0 : scroll.current?.scrollTop || board.scroll,
    });
  const [temporary, stage] = useState<{ point: Point }>();
  const focusedHome =
    "homeRevision" in camera && showHomes
      ? space.homes?.find((h) => h.revision === camera.homeRevision)
      : undefined;
  const view = useMemo<Viewport & { animate?: boolean }>(() => {
    if ("center" in camera) return camera;
    if (!focusedHome) return fitPlaces(rows);
    return {
      center: { lat: focusedHome.lat, lng: focusedHome.lng },
      zoom: camera.zoom,
      animate: true,
    };
  }, [camera, focusedHome, rows]);
  useLayoutEffect(() => {
    if ("homeRevision" in camera && !focusedHome) patch({ camera: view });
  }, [camera, focusedHome, view]);
  const [screen, setScreen] = useState<Screen>(null);
  const [archived, undo] = useState<Place>();
  const [added, mark] = useState<string>();
  const [height, sheet] = useState(0);
  const [ready, mapReady] = useState(false);
  const [settled, setSettled] = useState(false);
  const [here, setHere] = useState<Point>();
  const [locating, busy] = useState(false);
  const [locationError, warn] = useState("");
  const positionRequest = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const scrollTimer = useRef<number | undefined>(undefined);
  useLayoutEffect(
    () => () => window.clearTimeout(scrollTimer.current),
    [tab, list],
  );
  useLayoutEffect(() => {
    if (list && active && scroll.current)
      scroll.current.scrollTop = board.scroll;
  }, [tab, list, active, board.scroll]);
  const selectedCategory = useRef<HTMLButtonElement>(null);
  const current =
    screen && "id" in screen
      ? space.places.find((p) => p.id === screen.id)
      : undefined;
  const dismiss = useCallback(() => undo(undefined), []);
  useEffect(() => {
    if (active && list)
      selectedCategory.current?.scrollIntoView({
        block: "nearest",
        inline: "nearest",
      });
  }, [active, list, filters.category]);
  useEffect(() => {
    if (screen && "id" in screen && !current) {
      setOverlay(undefined);
      setScreen(null);
      notify(tr("다른 기기에서 이 장소를 삭제했어요."));
    }
  }, [screen, current, notify]);
  useEffect(() => {
    if (!added) return;
    const timer = setTimeout(() => mark(undefined), 750);
    return () => clearTimeout(timer);
  }, [added]);
  useEffect(() => {
    const clear = () => {
      if (!document.hidden) return;
      positionRequest.current++;
      busy(false);
      setHere(undefined);
    };
    document.addEventListener("visibilitychange", clear);
    return () => {
      positionRequest.current++;
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);
  useEffect(() => {
    if (!visitId) return;
    const timer = setTimeout(() => completed(undefined), 8000);
    return () => clearTimeout(timer);
  }, [visitId]);
  const recorded = space.places.find((p) => p.id === visitId && p.visited_on);
  const photos = useMemo(
    () =>
      new Set(
        groups.visited
          .filter((p) => photosForPlace(space, p.id).length > 0)
          .map((p) => p.id),
      ),
    [groups, space],
  );
  const scope = useMemo(() => {
    if (!area) return rows;
    const ids = new Set(area);
    return rows.filter((p) => ids.has(p.id) && located(p));
  }, [rows, area]);
  const counts = useMemo(
    () =>
      savedPlaceCounts(
        filterPlaces(scope, query, { ...filters, category: "전체" }, photos),
      ),
    [scope, filters, query, photos],
  );
  const items = useMemo(
    () => filterPlaces(scope, query, filters, photos),
    [scope, query, filters, photos],
  );
  const pins = useMemo(() => items.filter(located), [items]);
  const ratings = useMemo(
    () => ratingsFor(space.placeReviews),
    [space.placeReviews],
  );
  const activeOrder = order === "가까운 순" && !here ? "최근 저장순" : order;
  const ordered = useMemo(
    () => sortPlaces(items, activeOrder, ratings, here),
    [items, activeOrder, ratings, here],
  );
  const tags = [
    list || filters.category === "전체" ? "" : tr(filters.category),
    filters.visit === "전체" ? "" : tr(filters.visit),
    space.members.find((m) => m.user_id === filters.author)?.nickname,
    filters.photos && t("사진이 있는 장소", "С фотографиями"),
    area && t("이 화면 안", "В этой области"),
  ].filter(Boolean);
  const resultLabel =
    query || tags.length
      ? tr("검색 결과")
      : filters.category === "전체"
        ? tr("저장한 곳")
        : tr(filters.category);
  function changeTab(next: MapTab) {
    if (tab === next) return;
    positionRequest.current++;
    busy(false);
    warn("");
    completed(undefined);
    close();
    setVisible([]);
    switchTo(next, list ? (scroll.current?.scrollTop ?? 0) : board.scroll);
  }
  function detail(p: Place) {
    setOverlay(undefined);
    stage(undefined);
    setScreen({ type: "detail", id: p.id });
  }
  function close() {
    setOverlay(undefined);
    setScreen(null);
  }
  function openHomes(nearby: string[] = []) {
    setOverlay(undefined);
    stage(undefined);
    setScreen({ type: "homes", nearby });
  }
  function visitHome(home: Home) {
    close();
    setShowHomes(true);
    setView({ homeRevision: home.revision, zoom: 17 });
  }
  function apply(f: Filters, q = query) {
    window.clearTimeout(scrollTimer.current);
    setFilters(f);
    search(q);
    if (!list && q !== query && q) {
      const results = filterPlaces(scope, q, f, photos);
      if (results.some(located)) setView(fitPlaces(results));
    }
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  function focus(p: Place, confirmation?: string) {
    const next = mapTab(p);
    const matches = next === tab && items.some((item) => item.id === p.id);
    const target: Partial<Board> = { list: !located(p), area: undefined };
    if (!matches)
      Object.assign(target, { query: "", filters: emptyFilters, scroll: 0 });
    if (located(p))
      target.camera = { center: { lat: p.lat, lng: p.lng }, zoom: 16 };
    if (!located(p)) expand(false);
    setOverlay(undefined);
    completed(undefined);
    switchTo(
      next,
      list ? (scroll.current?.scrollTop ?? 0) : board.scroll,
      target,
    );
    setScreen({ type: "detail", id: p.id, confirmation });
  }
  function visitedPlace(id: string) {
    close();
    completed(id);
  }
  useLayoutEffect(() => {
    if (screen?.type === "detail" && current && mapTab(current) !== tab)
      close();
  }, [screen, current, tab]);
  function saved(p: Place) {
    if (mapTab(p) !== tab && p.visited_on) {
      visitedPlace(p.id);
      return;
    }
    if (screen?.type === "edit" && !screen.original) mark(p.id);
    focus(
      p,
      screen?.type === "edit" && screen.original
        ? screen.mode === "move"
          ? "핀 위치를 변경했어요"
          : "장소를 수정했어요"
        : located(p)
          ? "우리 맛집 지도에 저장했어요"
          : "맛집 목록에 저장했어요",
    );
  }
  function createPin(point?: Point) {
    if (temporary && !overlay)
      setOverlay({ center: temporary.point, zoom: view.zoom });
    setScreen({ type: "edit", mode: "pin", point });
    stage(undefined);
  }
  function cancelPin() {
    setOverlay(undefined);
    stage(undefined);
  }
  function chooseOrder(value: PlaceSort) {
    const id = ++positionRequest.current;
    warn("");
    busy(false);
    if (value !== "가까운 순") {
      sort(value);
      return;
    }
    if (!navigator.geolocation) {
      warn("이 기기에서 위치를 확인할 수 없어요. 지도를 직접 옮겨 주세요.");
      return;
    }
    busy(true);
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        if (positionRequest.current !== id || document.hidden) return;
        setHere({ lat: coords.latitude, lng: coords.longitude });
        sort(value);
        busy(false);
      },
      (e) => {
        if (positionRequest.current !== id) return;
        busy(false);
        warn(
          e.code === 1
            ? "위치 권한이 꺼져 있어요. 지도를 직접 옮겨 주세요."
            : "위치를 찾지 못했어요. 잠시 후 다시 시도해 주세요.",
        );
      },
      { timeout: 8000, maximumAge: 30000 },
    );
  }
  const openSearch = () => setScreen({ type: "search" });
  const add = () => setScreen({ type: "add" });
  const reset = () => {
    patch({ area: undefined });
    apply(emptyFilters, "");
  };
  const empty = (
    <div className={css.blank}>
      <div className={css.friends}>
        <span className={css.dog}>
          <Face dog />
        </span>
        <span className={css.bunny}>
          <Face dog={false} />
        </span>
      </div>
      <strong>
        {!rows.length
          ? visited
            ? t(
                "함께 다녀온 첫 장소를 기록해 보세요",
                "Отметьте первое место, где побывали вместе",
              )
            : tr("우리 함께 가고 싶은 곳을 모아볼까?")
          : filters.category !== "전체" && !counts.get(filters.category)
            ? t(
                "아직 " + filters.category + "에 저장한 곳이 없어요",
                "В категории «" + tr(filters.category) + "» пока пусто",
              )
            : tr("조건에 맞는 장소가 없어요")}
      </strong>
      {rows.length ? (
        <button className="link" onClick={reset}>
          {tr("검색과 필터 초기화")}
        </button>
      ) : (
        <div className={css.first}>
          <button className="primary" onClick={openSearch}>
            {tr("첫 맛집 검색하기")}
          </button>
          <button className="secondary" onClick={() => createPin()}>
            {tr("지도에서 핀 찍기")}
          </button>
        </div>
      )}
    </div>
  );
  const showUI = !temporary && screen?.type !== "detail";
  // A long press can land exactly on a hidden house. Do not construct an
  // outbound search URL for that point, even before the user opens the link.
  const nearHome =
    temporary &&
    space.homes?.some((home) => samePoint(home, temporary.point, 0.00001));
  return (
    <div
      className={css.page}
      hidden={!active}
      data-editing={temporary ? "" : undefined}
      data-board={tab}
      data-full={full}
      data-list={list}
    >
      {!full && !temporary && (
        <>
          <div
            className={css.boards}
            role="group"
            aria-label={t("장소 지도", "Карты мест")}
          >
            {(["wish", "visited"] as const).map((key) => (
              <button
                key={key}
                aria-pressed={key === tab}
                onClick={() => changeTab(key)}
              >
                <span aria-hidden="true">{key === "wish" ? "♥" : "✓"}</span>
                {key === "wish"
                  ? t("가고 싶은 곳", "Хотим посетить")
                  : t("다녀온 곳", "Уже были")}
                <b>{groups[key].length}</b>
              </button>
            ))}
          </div>
          <div className={css.bar}>
            {list ? (
              <label className={css.search}>
                <SymbolIcon name="search" />
                <input
                  type="search"
                  aria-label={tr("저장한 장소 검색")}
                  placeholder={tr("장소명, 지역, 메뉴 검색")}
                  enterKeyHint="search"
                  value={query}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing)
                      e.currentTarget.blur();
                  }}
                  onChange={(e) => {
                    search(e.target.value);
                    if (scroll.current) scroll.current.scrollTop = 0;
                  }}
                />
              </label>
            ) : (
              <button
                className={css.search}
                onClick={openSearch}
                aria-label={tr("맛집, 카페 또는 지역 검색")}
              >
                <SymbolIcon name="search" />
                <span>{query || tr("맛집, 카페 검색")}</span>
              </button>
            )}
            <button
              className={css.filter}
              aria-pressed={!!tags.length}
              onClick={() => setScreen({ type: "filter" })}
            >
              <Icon name="settings" size={17} />
              {tr("필터")}
              {tags.length || ""}
            </button>
            <button
              className="icon-btn"
              onClick={() => setScreen({ type: "archive" })}
              aria-label={tr("내가 삭제한 장소")}
            >
              <Icon name="trash" size={18} />
            </button>
            {!list && (
              <button
                className="icon-btn"
                aria-label={tr("지도 전체 화면")}
                onClick={() => expand(true)}
              >
                <SymbolIcon name="expand" />
              </button>
            )}
          </div>
          <div
            className={css.categories}
            role="group"
            aria-label={tr("장소 카테고리")}
          >
            {(["전체", ...placeCategories] as const).map((category) => (
              <button
                key={category}
                ref={filters.category === category ? selectedCategory : null}
                aria-pressed={filters.category === category}
                onClick={() => apply(selectPlaceCategory(filters, category))}
              >
                {tr(category)} <span>{counts.get(category) ?? 0}</span>
              </button>
            ))}
          </div>
          {(tags.length > 0 || (!list && query)) && (
            <div className={css.tags}>
              <span>
                {[!list && query, ...tags].filter(Boolean).join(" · ")}
              </span>
              <button onClick={reset}>
                {tr("초기화")} <Icon name="close" size={14} />
              </button>
            </div>
          )}
        </>
      )}
      <div className={css.canvas} hidden={list}>
        <PlaceMap
          {...(overlay ?? view)}
          active={
            active &&
            !list &&
            (!screen ||
              screen.type === "detail" ||
              screen.type === "homes" ||
              screen.type === "add")
          }
          scope={tab}
          onVisible={setVisible}
          onView={(center, zoom, privateView) => {
            if (focusedHome && samePoint(center, focusedHome))
              setView({ homeRevision: focusedHome.revision, zoom });
            else if (screen?.type !== "detail" && !temporary)
              setView({
                center,
                zoom,
                privateView:
                  privateView ||
                  ("center" in camera &&
                    camera.privateView &&
                    samePoint(center, camera.center)),
              });
            else setOverlay({ center, zoom });
          }}
          onLocation={setHere}
          onReady={mapReady}
          onSettledChange={setSettled}
          places={pins}
          homes={showHomes ? space.homes : undefined}
          onHome={openHomes}
          selectedId={current?.id}
          onSelect={detail}
          focusInset={screen?.type === "detail" ? height : 0}
          newId={added}
          onLongPress={(point) => {
            setScreen(null);
            stage({ point });
            setOverlay({ center: point, zoom: view.zoom });
          }}
          originalPoint={temporary?.point}
          marker={temporary ? "temporary" : undefined}
        />
        {showUI && (
          <>
            {ready && pins.length === 0 && (
              <div className={css.mapEmpty} role="status">
                {!rows.length
                  ? visited
                    ? t(
                        "함께 다녀온 곳에 첫 핀을 찍어 보세요",
                        "Отметьте первое место, где побывали вместе",
                      )
                    : t(
                        "함께 가고 싶은 곳에 첫 핀을 찍어 보세요",
                        "Отметьте первое место, куда хотите сходить",
                      )
                  : !items.length
                    ? tr("조건에 맞는 장소가 없어요")
                    : t(
                        "목록에서 장소의 위치를 지정해 주세요",
                        "Укажите координаты места в списке",
                      )}
              </div>
            )}
            <div className={css.jumps}>
              {ready && (
                <button
                  onClick={() => {
                    reset();
                    setView(fitPlaces(rows));
                  }}
                >
                  <Icon name="date" size={16} />
                  {tr("전체 핀")}
                </button>
              )}
              <button
                className={css.homes}
                aria-label={tr("우리 집")}
                aria-haspopup="dialog"
                onClick={() => openHomes()}
              >
                <Icon name="home" size={16} />
                {t("우리 집", "Дома")}
              </button>
            </div>
            {full && (
              <button
                className={css.exit}
                aria-label={tr("전체 화면 닫기")}
                onClick={() => expand(false)}
              >
                <Icon name="close" />
              </button>
            )}
            {ready && (
              <button
                className={css.area}
                disabled={!settled}
                onClick={() => {
                  expand(false);
                  toggle(true, visible);
                }}
              >
                {t("이 화면에서 보기", "В этой области")} · {visible.length}
              </button>
            )}
            <div className={css.add}>
              <button onClick={() => createPin()}>
                <Icon name="plus" size={18} />
                {t("핀 추가", "Метка")}
              </button>
              <button onClick={add} aria-label={tr("장소 추가")}>
                •••
              </button>
            </div>
          </>
        )}
      </div>
      {temporary && (
        <section className={css.pin}>
          <div>
            <strong>{tr("이 위치에 핀 찍기")}</strong>
            <button onClick={cancelPin}>{tr("취소")}</button>
          </div>
          <PinContext
            key={temporary.point.lat + "," + temporary.point.lng}
            point={temporary.point}
            rows={rows}
            privatePoint={!!nearHome}
          />
          <div>
            <button
              className="secondary"
              disabled={!settled}
              onClick={() => createPin()}
            >
              {tr("위치 조정")}
            </button>
            {!nearHome && (
              <a
                href={
                  settled
                    ? naverSearch(
                        temporary.point.lat + "," + temporary.point.lng,
                      )
                    : undefined
                }
                aria-disabled={!settled}
                target="_blank"
                rel="noopener noreferrer"
              >
                {tr("네이버지도에서 열기")}
              </a>
            )}
          </div>
          <button
            className="primary"
            disabled={!settled}
            onClick={() => createPin(temporary.point)}
          >
            {tr("이 위치에 장소 저장")}
          </button>
        </section>
      )}
      {!full && !temporary && (
        <div className={css.base}>
          <button
            className={css.grip}
            aria-label={
              list
                ? t("목록 내리기", "Свернуть список")
                : t("목록 올리기", "Развернуть список")
            }
            onPointerDown={(e) => {
              grip.current = e.clientY;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerCancel={() => {
              grip.current = undefined;
            }}
            onPointerUp={(e) => {
              if (grip.current === undefined) return;
              const dy = e.clientY - grip.current;
              grip.current = undefined;
              toggle(Math.abs(dy) > 16 ? dy < 0 : !list);
            }}
            onClick={(e) => {
              if (!e.detail) toggle(!list);
            }}
          >
            <span />
          </button>
          <div className={css.tabs}>
            <button aria-pressed={!list} onClick={() => toggle(false)}>
              <SymbolIcon name="map" size={17} />
              {tr("지도")}
            </button>
            <button aria-pressed={list} onClick={() => toggle(true)}>
              <SymbolIcon name="list" size={17} />
              {tr("목록")}
            </button>
          </div>
          {list ? (
            <label className={css.order}>
              <Icon name="sort" size={16} />
              <select
                aria-label={tr("목록 정렬")}
                value={activeOrder}
                onChange={(e) => chooseOrder(e.target.value as PlaceSort)}
              >
                {placeSorts
                  .filter((s) => visited || !s.includes("방문순"))
                  .map((s) => (
                    <option key={s} value={s}>
                      {tr(s)}
                    </option>
                  ))}
              </select>
            </label>
          ) : (
            <button className={css.total} onClick={() => toggle(true)}>
              {resultLabel} <b>{items.length}</b>
              <Icon name="right" size={16} />
            </button>
          )}
        </div>
      )}
      <div
        ref={scroll}
        className={css.list}
        hidden={!list}
        onScroll={(e) => {
          // Avoid rendering hundreds of cards on every scroll event.
          const top = e.currentTarget.scrollTop;
          window.clearTimeout(scrollTimer.current);
          if (list && active && top !== board.scroll)
            scrollTimer.current = window.setTimeout(
              () => patch({ scroll: top }),
              100,
            );
        }}
      >
        {locating && <p role="status">{tr("현재 위치를 확인하고 있어요…")}</p>}
        {locationError && (
          <div className={css.error} role="alert">
            {placeMessage(lang, locationError)}
            <button className="link" onClick={() => chooseOrder("가까운 순")}>
              {tr("다시 시도")}
            </button>
          </div>
        )}
        <div className={css.listHead}>
          <h2>
            {resultLabel} <b>{items.length}</b>
          </h2>
          <button onClick={add} aria-label={tr("장소 추가")}>
            <Icon name="plus" size={17} />
            {tr("장소 추가")}
          </button>
        </div>
        {list && !items.length && empty}
        {list &&
          ordered.map((p) => (
            <Card
              key={p.id}
              place={p}
              show={() => detail(p)}
              here={order === "가까운 순" ? here : undefined}
              locate={() =>
                located(p)
                  ? focus(p)
                  : setScreen({ type: "edit", original: p, mode: "move" })
              }
            />
          ))}
      </div>
      {recorded && (
        <div role="status" className={css.success}>
          <span>
            {t(
              "다녀온 곳 지도에 기록했어요.",
              "Место добавлено на карту «Уже были».",
            )}
          </span>
          <button onClick={() => focus(recorded)}>
            {located(recorded) ? tr("지도에서 보기") : tr("목록 보기")}
          </button>
          <button aria-label={tr("닫기")} onClick={() => completed(undefined)}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {archived && (
        <Undo key={archived.id} place={archived} dismiss={dismiss} />
      )}
      {screen?.type === "homes" && (
        <HomeSheet
          key={uid}
          view={view}
          visible={showHomes}
          setVisible={setShowHomes}
          close={close}
          visit={visitHome}
          nearby={pins.filter((p) => screen.nearby.includes(p.id))}
          selectPlace={detail}
        />
      )}
      {screen?.type === "add" && (
        <Dialog title={tr("장소 추가")} onClose={close}>
          <div className={css.methods}>
            {methods.map(([mode, icon, title, hint]) => (
              <button
                key={mode}
                aria-label={tr(title)}
                onClick={() => setScreen({ type: "edit", mode })}
              >
                <span>
                  <SymbolIcon name={icon} size={23} />
                </span>
                <span className={css.info}>
                  <strong>{tr(title)}</strong>
                  <small>{tr(hint)}</small>
                </span>
                <Icon name="right" size={17} />
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {screen?.type === "filter" && (
        <FilterDialog
          list={list}
          rows={scope}
          photos={photos}
          visited={visited}
          value={filters}
          query={query}
          close={close}
          apply={(f) => {
            apply(f);
            close();
          }}
        />
      )}
      {screen?.type === "archive" && <Archive close={close} />}
      {screen?.type === "search" && (
        <PlaceSearch
          initialQuery={query}
          userId={uid}
          places={space.places}
          savedHere={rows}
          close={close}
          onFilter={(q) => {
            apply(emptyFilters, q);
            toggle(true);
            expand(false);
            close();
          }}
          onSelect={focus}
          onPin={createPin}
        />
      )}
      {screen?.type === "edit" && (
        <PlaceEditor
          visited={visited}
          view={overlay ?? view}
          original={screen.original}
          point={screen.point}
          mode={screen.mode}
          saved={saved}
          onDuplicate={focus}
          close={() => (screen.original ? detail(screen.original) : close())}
        />
      )}
      {current && mapTab(current) === tab && screen?.type === "detail" && (
        <PlaceDetail
          key={current.id}
          place={current}
          onClose={close}
          initialStage={list ? 2 : 1}
          onVisited={visitedPlace}
          onSheetHeight={sheet}
          confirmation={screen.confirmation}
          onEdit={() =>
            setScreen({ type: "edit", original: current, mode: "direct" })
          }
          onMove={() =>
            setScreen({ type: "edit", original: current, mode: "move" })
          }
          onArchived={(p) => {
            close();
            undo(p);
          }}
          onPlan={() => setScreen({ type: "plan", id: current.id })}
        />
      )}
      {current && screen?.type === "plan" && (
        <PlacePlan place={current} close={close} />
      )}
    </div>
  );
}
