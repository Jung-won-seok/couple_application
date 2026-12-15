"use client";
import { useCallback, useEffect, useState, useMemo, useRef } from "react";
import { placeCategories, type Place } from "../lib/model";
import {
  cities,
  emptyFilters,
  filterPlaces,
  fitPlaces,
  located,
  ratingsFor,
  visitGroups,
  placeRegion,
  sortPlaces,
  placeSorts,
  distanceMetres,
  type PlaceSort,
  type Point,
  type Filters,
  type Viewport,
} from "../lib/places";
import { archivedPlaces, restorePlace } from "../lib/placeActions";
import { message } from "../lib/db";
import { naverSearch } from "../lib/naver";
import { useRoom } from "./room";
import { Dialog, Icon, Notice, useAction } from "./ui";
import { PlaceMap, categoryIcons } from "./PlaceMap";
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
  ["search", "search", "장소 검색해서 저장", "상호명이나 지역으로 찾아봐요"],
  ["pin", "pin", "지도에서 핀 찍기", "지도에서 원하는 곳을 길게 눌러도 돼요"],
  [
    "link",
    "link",
    "네이버지도 공유 링크로 등록",
    "링크나 공유 글을 붙여넣고 위치를 확인해요",
  ],
  ["direct", "pen", "장소 직접 입력", "위치를 몰라도 이름으로 먼저 저장해요"],
] as const;

function FilterDialog({
  value,
  query,
  apply,
  close,
}: {
  value: Filters;
  query: string;
  apply: (v: Filters) => void;
  close: () => void;
}) {
  const { space } = useRoom();
  const [f, set] = useState(value);
  const n = filterPlaces(space.places, query, f).length;
  const regions = [...new Set(space.places.map(placeRegion))].sort((a, b) =>
    a.localeCompare(b, "ko"),
  );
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
              key={v}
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
    <Dialog onClose={close} title="맛집 필터">
      <div className="stack">
        {options(
          "방문 상태",
          "visit",
          visitGroups.map((v) => [v, v]),
        )}
        {options("저장한 사람", "author", [
          ["", "전체"],
          ...space.members.map((m): [string, string] => [
            m.user_id,
            m.nickname,
          ]),
        ])}
        {options(
          "카테고리",
          "category",
          (["전체", ...placeCategories] as const).map((v) => [v, v]),
        )}
        {options("지역", "region", [
          ["", "전체"],
          ...regions.map((r): [string, string] => [r, r]),
        ])}
        <div className={css.apply}>
          <button className="secondary" onClick={() => set(emptyFilters)}>
            초기화
          </button>
          <button className="primary" onClick={() => apply(f)}>
            {n}곳 보기
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function Archive({ close }: { close: () => void }) {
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
      title="내가 삭제한 장소"
      onClose={() => {
        if (!action.busy) close();
      }}
    >
      <div className="stack">
        <p className={css.hint}>
          {rows?.length
            ? "장소를 복구하면 두 사람의 후기도 함께 돌아와요."
            : rows
              ? "삭제한 장소가 없어요."
              : failure
                ? ""
                : "불러오는 중…"}
        </p>
        <Notice text={failure || action.error} />
        {(failure || action.error) && (
          <button className="secondary" onClick={() => retry((a) => a + 1)}>
            새로 불러오기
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
                notify("장소를 복구했어요.");
                close();
              })
            }
          >
            <span className={css.info}>
              <strong>{p.name}</strong>
              <small>{p.address || p.category}</small>
            </span>
            <b>복구</b>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function Undo({ place, dismiss }: { place: Place; dismiss: () => void }) {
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
      <span>{error || place.name + " 삭제됨"}</span>
      <button
        disabled={busy}
        onClick={() =>
          run(async () => {
            await restorePlace(place);
            await refresh();
            dismiss();
            notify("장소와 후기를 복구했어요.");
          })
        }
      >
        {busy ? "복구 중…" : "실행 취소"}
      </button>
      <button aria-label="알림 닫기" disabled={busy} onClick={dismiss}>
        <Icon name="close" size={17} />
      </button>
    </div>
  );
}

function Card({
  place,
  rating,
  here,
  show,
  locate,
}: {
  place: Place;
  rating?: string;
  here?: Point;
  show: () => void;
  locate: () => void;
}) {
  const m = useRoom().space.members.find((m) => m.user_id === place.author_id);
  const distance = distanceMetres(place, here);
  return (
    <article className={css.card}>
      <button className={css.main} onClick={show}>
        <span className={m?.slot === 1 ? css.dog : css.bunny}>
          <Face dog={m?.slot === 1} />
        </span>
        <span className={css.info}>
          <small>
            <SymbolIcon name={place.category} size={15} />
            {place.category} · {m?.nickname} 저장
          </small>
          <strong>{place.name}</strong>
          <small>
            {place.address ||
              (located(place) ? "지도에 핀 표시됨" : "위치 미지정")}
          </small>
          {place.menu && <small className={css.menu}>{place.menu}</small>}
        </span>
        <span className={css.rating}>
          {rating ? "★ " + rating : "후기 없음"}
          {Number.isFinite(distance) && (
            <small>
              {distance < 1000
                ? Math.round(distance) + "m"
                : (distance / 1000).toFixed(1) + "km"}
            </small>
          )}
        </span>
      </button>
      <div className={css.cardBase}>
        <span data-visited={!!place.visited_on}>
          {place.revisit
            ? "★ 또 가고 싶어요"
            : place.visited_on
              ? "✓ 다녀왔어요"
              : "가고 싶어요"}
        </span>
        <button onClick={locate}>
          <Icon name="date" size={16} />
          {located(place) ? "지도에서 보기" : "위치 지정"}
        </button>
      </div>
    </article>
  );
}

type Screen =
  | { type: "detail" | "plan"; id: string; confirmation?: string }
  | {
      type: "edit";
      original?: Place;
      mode: "direct" | "move" | "link" | "pin";
      point?: Point;
    }
  | { type: "add" | "search" | "archive" | "filter" }
  | null;

export function Places({ leave }: { leave: () => void }) {
  const { space, uid, notify } = useRoom();
  const [view, setView] = useState<Viewport>(() => fitPlaces(space.places));
  const [list, toggle] = useState(false);
  const [full, expand] = useState(false);
  const [query, search] = useState("");
  const [filters, setFilters] = useState(emptyFilters);
  const [screen, setScreen] = useState<Screen>(null);
  const [temporary, stage] = useState<{ point: Point; before: Viewport }>();
  const [archived, undo] = useState<Place>();
  const [added, mark] = useState<string>();
  const [height, sheet] = useState(0);
  const [ready, mapReady] = useState(false);
  const [settled, setSettled] = useState(false);
  const [regionIds, scope] = useState<Set<string>>();
  const visible = useRef<string[]>([]);
  const [order, sort] = useState<PlaceSort>("최근 저장순");
  const [here, setHere] = useState<Point>();
  const [locating, busy] = useState(false);
  const [locationError, warn] = useState("");
  const positionRequest = useRef(0);
  const scroll = useRef<HTMLDivElement>(null);
  const current =
    screen && "id" in screen
      ? space.places.find((p) => p.id === screen.id)
      : undefined;
  const dismiss = useCallback(() => undo(undefined), []);
  useEffect(() => {
    if (screen && "id" in screen && !current) {
      setScreen(null);
      notify("다른 기기에서 이 장소를 삭제했어요.");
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
      sort((s) => (s === "가까운 순" ? "최근 저장순" : s));
    };
    document.addEventListener("visibilitychange", clear);
    return () => {
      positionRequest.current++;
      document.removeEventListener("visibilitychange", clear);
    };
  }, []);
  const matches = useMemo(
    () => filterPlaces(space.places, query, filters),
    [space.places, query, filters],
  );
  const items = useMemo(
    () => (regionIds ? matches.filter((p) => regionIds.has(p.id)) : matches),
    [matches, regionIds],
  );
  const pins = useMemo(() => matches.filter(located), [matches]);
  const ratings = useMemo(
    () => ratingsFor(space.placeReviews),
    [space.placeReviews],
  );
  const ordered = useMemo(
    () => sortPlaces(items, order, ratings, here),
    [items, order, ratings, here],
  );
  const tags = [
    filters.category === "전체" ? "" : filters.category,
    filters.visit === "전체" ? "" : filters.visit,
    space.members.find((m) => m.user_id === filters.author)?.nickname,
    filters.region,
    regionIds && "이 지역",
  ].filter(Boolean);
  const filtered = !!(query || tags.length);
  function detail(p: Place) {
    stage(undefined);
    setScreen({ type: "detail", id: p.id });
  }
  function close() {
    setScreen(null);
  }
  function apply(f: Filters, q = query) {
    setFilters(f);
    search(q);
    scope(undefined);
    const results = filterPlaces(space.places, q, f);
    if (results.some(located)) setView(fitPlaces(results));
    if (scroll.current) scroll.current.scrollTop = 0;
  }
  function focus(p: Place, confirmation?: string) {
    if (!filterPlaces([p], query, filters).length) {
      search("");
      setFilters(emptyFilters);
    }
    if (!regionIds?.has(p.id)) scope(undefined);
    if (located(p)) {
      toggle(false);
      setView({
        center: { lat: p.lat, lng: p.lng },
        zoom: Math.max(view.zoom, 16),
      });
    } else {
      toggle(true);
      expand(false);
    }
    setScreen({ type: "detail", id: p.id, confirmation });
  }
  function saved(p: Place) {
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
    if (!point && temporary) setView({ center: temporary.point, zoom: view.zoom });
    setScreen({ type: "edit", mode: "pin", point });
    stage(undefined);
  }
  function cancelPin() {
    if (temporary) setView(temporary.before);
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
      warn("위치 확인을 지원하지 않아요. 지역 필터를 이용해 주세요.");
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
            ? "위치 권한이 꺼져 있어요. 지역 필터로도 찾을 수 있어요."
            : "위치를 찾지 못했어요. 잠시 후 다시 시도해 주세요.",
        );
      },
      { timeout: 8000, maximumAge: 30000 },
    );
  }
  const openSearch = () => setScreen({ type: "search" });
  const add = () => setScreen({ type: "add" });
  const reset = () => apply(emptyFilters, "");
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
        {space.places.length
          ? "조건에 맞는 장소가 없어요"
          : "우리 함께 가고 싶은 곳을 모아볼까?"}
      </strong>
      {space.places.length ? (
        <button className="link" onClick={reset}>
          검색과 필터 초기화
        </button>
      ) : (
        <div className={css.first}>
          <button className="primary" onClick={openSearch}>
            첫 맛집 검색하기
          </button>
          <button className="secondary" onClick={() => createPin()}>
            지도에서 핀 찍기
          </button>
        </div>
      )}
    </div>
  );
  const showUI = !temporary && screen?.type !== "detail";
  return (
    <div className={css.page} data-full={full} data-list={list}>
      {!full && !temporary && (
        <>
          <div className={css.head}>
            <button
              className="icon-btn"
              onClick={leave}
              aria-label="데이트로 돌아가기"
            >
              <Icon name="left" size={22} />
            </button>
            <h1>맛집 지도</h1>
            <button
              className={css.archive}
              onClick={() => setScreen({ type: "archive" })}
            >
              <Icon name="trash" size={16} />
              내가 삭제한 장소
            </button>
            {!list && (
              <button
                className="icon-btn"
                aria-label="지도 전체 화면"
                onClick={() => expand(true)}
              >
                <SymbolIcon name="expand" />
              </button>
            )}
          </div>
          <div className={css.bar}>
            <button
              className={css.search}
              onClick={openSearch}
              aria-label="맛집, 카페 또는 지역 검색"
            >
              <SymbolIcon name="search" />
              <span>{query || "맛집, 카페 또는 지역 검색"}</span>
            </button>
            <button
              className={css.filter}
              aria-pressed={!!tags.length}
              onClick={() => setScreen({ type: "filter" })}
            >
              <Icon name="settings" size={17} />
              필터{tags.length || ""}
            </button>
          </div>
          {filtered && (
            <div className={css.tags}>
              <span>{[query, ...tags].filter(Boolean).join(" · ")}</span>
              <button onClick={reset}>
                초기화 <Icon name="close" size={14} />
              </button>
            </div>
          )}
        </>
      )}
      <div className={css.canvas} hidden={list}>
        <PlaceMap
          {...view}
          active={!list && (!screen || screen.type === "detail")}
          onView={(center, zoom) => setView({ center, zoom })}
          onLocation={setHere}
          onReady={mapReady}
          onSettledChange={setSettled}
          onVisibleIds={(ids) => {
            visible.current = ids;
          }}
          places={pins}
          selectedId={current?.id}
          onSelect={detail}
          focusInset={screen?.type === "detail" ? height : 0}
          newId={added}
          onLongPress={(point) => {
            setScreen(null);
            stage({ point, before: temporary?.before ?? view });
            setView({ center: point, zoom: view.zoom });
          }}
          originalPoint={temporary?.point}
          marker={temporary ? "temporary" : undefined}
        />
        {showUI && (
          <>
            {ready && (
              <div className={css.jumps}>
                {Object.entries(cities).map(([city, center]) => (
                  <button
                    key={city}
                    onClick={() => {
                      scope(undefined);
                      setView({ center, zoom: 13 });
                    }}
                  >
                    {city}
                  </button>
                ))}
                <button
                  onClick={() => {
                    reset();
                    setView(fitPlaces(space.places));
                  }}
                >
                  <Icon name="date" size={16} />
                  전체 핀
                </button>
              </div>
            )}
            {full && (
              <button
                className={css.exit}
                aria-label="전체 화면 닫기"
                onClick={() => expand(false)}
              >
                <Icon name="close" />
              </button>
            )}
            {ready && pins.length > 0 && (
              <button
                className={css.local}
                disabled={!settled}
                onClick={() => {
                  scope(new Set(visible.current));
                  toggle(true);
                  expand(false);
                  if (scroll.current) scroll.current.scrollTop = 0;
                }}
              >
                <SymbolIcon name="list" size={17} />이 지역 보기
              </button>
            )}
            <button className={css.add} onClick={add} aria-label="장소 추가">
              <Icon name="plus" size={22} />
              장소 추가
            </button>
          </>
        )}
      </div>
      {temporary && (
        <section className={css.pin}>
          <div>
            <strong>이 위치에 핀 찍기</strong>
            <button onClick={cancelPin}>취소</button>
          </div>
          <div>
            <button className="secondary" disabled={!settled} onClick={() => createPin()}>
              위치 조정
            </button>
            <a
              href={settled ? naverSearch(temporary.point.lat + "," + temporary.point.lng) : undefined}
              aria-disabled={!settled}
              target="_blank"
              rel="noopener noreferrer"
            >
              네이버지도에서 열기
            </a>
          </div>
          <button className="primary" disabled={!settled} onClick={() => createPin(temporary.point)}>
            이 위치에 장소 저장
          </button>
        </section>
      )}
      {!full && !temporary && (
        <div className={css.base}>
          <div className={css.tabs}>
            <button aria-pressed={!list} onClick={() => toggle(false)}>
              <SymbolIcon name="map" size={17} />
              지도
            </button>
            <button aria-pressed={list} onClick={() => toggle(true)}>
              <SymbolIcon name="list" size={17} />
              목록
            </button>
          </div>
          {list ? (
            <label className={css.order}>
              <Icon name="sort" size={16} />
              <select
                aria-label="목록 정렬"
                value={order}
                onChange={(e) => chooseOrder(e.target.value as PlaceSort)}
              >
                {placeSorts.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </label>
          ) : (
            <button className={css.total} onClick={() => toggle(true)}>
              {filtered ? "검색 결과" : "저장한 곳"} <b>{items.length}</b>
              <Icon name="right" size={16} />
            </button>
          )}
        </div>
      )}
      <div ref={scroll} className={css.list} hidden={!list}>
        {locating && <p role="status">현재 위치를 확인하고 있어요…</p>}
        {locationError && (
          <div className={css.error} role="alert">
            {locationError}
            <button className="link" onClick={() => chooseOrder("가까운 순")}>
              다시 시도
            </button>
            <button
              className="link"
              onClick={() => setScreen({ type: "filter" })}
            >
              지역 필터
            </button>
          </div>
        )}
        <div className={css.listHead}>
          <h2>
            {filtered ? "검색 결과" : "저장한 곳"} <b>{items.length}</b>
          </h2>
          <button onClick={add} aria-label="장소 추가">
            <Icon name="plus" size={17} />
            장소 추가
          </button>
        </div>
        {list && !items.length && empty}
        {ordered.map((p) => (
          <Card
            key={p.id}
            place={p}
            rating={ratings.get(p.id)}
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
      {!list && !full && !temporary && !matches.length && empty}
      {archived && (
        <Undo key={archived.id} place={archived} dismiss={dismiss} />
      )}
      {screen?.type === "add" && (
        <Dialog title="장소 추가" onClose={close}>
          <div className={css.methods}>
            {methods.map(([mode, icon, title, hint]) => (
              <button
                key={mode}
                aria-label={title}
                onClick={() =>
                  mode === "search"
                    ? openSearch()
                    : setScreen({ type: "edit", mode })
                }
              >
                <span>
                  <SymbolIcon name={icon} size={23} />
                </span>
                <span className={css.info}>
                  <strong>{title}</strong>
                  <small>{hint}</small>
                </span>
                <Icon name="right" size={17} />
              </button>
            ))}
          </div>
        </Dialog>
      )}
      {screen?.type === "filter" && (
        <FilterDialog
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
          view={view}
          original={screen.original}
          point={screen.point}
          mode={screen.mode}
          saved={saved}
          onDuplicate={focus}
          close={() => (screen.original ? detail(screen.original) : close())}
        />
      )}
      {current && screen?.type === "detail" && (
        <PlaceDetail
          key={current.id}
          place={current}
          onClose={close}
          initialStage={list ? 2 : 1}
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
