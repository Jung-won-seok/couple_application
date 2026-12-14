"use client";
import { useEffect, useState, useMemo } from "react";
import { placeCategories, type Place, type Plan } from "../lib/model";
import {
  cities,
  emptyFilters,
  filterPlaces,
  fitPlaces,
  located,
  ratingsFor,
  visitGroups,
  type Filters,
  type Viewport,
} from "../lib/places";
import { archivedPlaces, restorePlace } from "../lib/placeActions";
import { message } from "../lib/db";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import { PlaceMap } from "./PlaceMap";
import { Face } from "./PlaceEntry";
import { PlaceDetail } from "./PlaceDetail";
import { PlaceEditor } from "./PlaceEditor";
import { PlaceSearch } from "./PlaceSearch";
import css from "./Places.module.css";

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
  return (
    <Dialog onClose={close} title="맛집 필터">
      <div className="stack">
        <div>
          <h3>카테고리</h3>
          <div className={css.options}>
            {(["전체", ...placeCategories] as const).map((category) => (
              <button
                key={category}
                aria-pressed={f.category === category}
                onClick={() => set({ ...f, category })}
              >
                {category}
              </button>
            ))}
          </div>
        </div>
        <div>
          <h3>방문 상태</h3>
          <div className={css.options}>
            {visitGroups.map((visit) => (
              <button
                key={visit}
                aria-pressed={f.visit === visit}
                onClick={() => set({ ...f, visit })}
              >
                {visit}
              </button>
            ))}
          </div>
        </div>
        <div>
          <h3>저장한 사람</h3>
          <div className={css.options}>
            {[{ user_id: "", nickname: "전체" }, ...space.members].map((m) => (
              <button
                key={m.user_id}
                aria-pressed={f.author === m.user_id}
                onClick={() => set({ ...f, author: m.user_id })}
              >
                {m.nickname}
              </button>
            ))}
          </div>
        </div>
        <div className={css.buttons}>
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

function AddPlan({ place, close }: { place: Place; close: () => void }) {
  const { open, space, today } = useRoom();
  const [time, set] = useState("");
  function plan(bucket = false, existing?: Plan) {
    close();
    open({
      type: "edit",
      kind: "date",
      plan: existing,
      bucket,
      day: today,
      presetPlaces: [place],
      presetTime: time,
    });
  }
  const ordered = space.plans
    .filter((p) => p.kind === "date" && p.start_day)
    .sort((a, b) => {
      const pastA = a.end_day! < today,
        pastB = b.end_day! < today;
      return pastA !== pastB
        ? Number(pastA) - Number(pastB)
        : (pastA ? -1 : 1) * a.start_day!.localeCompare(b.start_day!);
    });
  return (
    <Dialog title="데이트에 추가" onClose={close}>
      <div className="stack">
        <h3 className={css.wrap}>{place.name}</h3>
        <Field label="방문 시간 (선택)">
          <input
            type="time"
            value={time}
            onChange={(e) => set(e.target.value)}
          />
        </Field>
        <button className="primary" onClick={() => plan()}>
          <Icon name="plus" />새 데이트 만들기
        </button>
        <button className="secondary" onClick={() => plan(true)}>
          <Icon name="flag" />
          버킷리스트에 추가
        </button>
        <h3>기존 데이트에 추가</h3>
        {!ordered.length && (
          <p className={css.hint}>아직 날짜를 잡은 데이트가 없어요.</p>
        )}
        {ordered.map((p) => (
          <button className={css.row} onClick={() => plan(false, p)} key={p.id}>
            <span className={css.info}>
              <small>
                {p.start_day}
                {p.end_day! < today ? " · 지난 데이트" : ""}
              </small>
              <strong>{p.title}</strong>
            </span>
            {p.stops.some((s) => s.place_id === place.id) ? (
              <small>이미 추가됨</small>
            ) : (
              <Icon name="plus" />
            )}
          </button>
        ))}
      </div>
    </Dialog>
  );
}

function Archive({ close }: { close: () => void }) {
  const { notify, refresh } = useRoom();
  const [list, set] = useState<Place[]>();
  const [failure, fail] = useState("");
  const action = useAction();
  useEffect(() => {
    let alive = true;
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
  }, []);
  return (
    <Dialog
      title="내가 삭제한 장소"
      onClose={() => {
        if (!action.busy) close();
      }}
    >
      <div className="stack">
        <p className={css.hint}>
          {list?.length
            ? "장소를 복구하면 두 사람의 후기도 함께 돌아와요."
            : list
              ? "삭제한 장소가 없어요."
              : failure
                ? ""
                : "불러오는 중…"}
        </p>
        <Notice text={failure || action.error} />
        {list?.map((p) => (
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

type Screen =
  | { type: "detail" | "plan"; id: string }
  | { type: "edit"; original?: Place }
  | { type: "search" | "archive" | "filter" }
  | null;

export function Places({ leave }: { leave: () => void }) {
  const { space } = useRoom();
  const [view, setView] = useState<Viewport>(() => fitPlaces(space.places));
  const [list, toggle] = useState(false);
  const [query, search] = useState("");
  const [filters, setFilters] = useState(emptyFilters);
  const [screen, setScreen] = useState<Screen>(null);
  const current =
    screen && "id" in screen
      ? space.places.find((p) => p.id === screen.id)
      : undefined;
  useEffect(() => {
    // A remote archive closes the sheet permanently, even if restored later.
    if (screen && "id" in screen && !current) setScreen(null);
  }, [screen, current]);
  const items = useMemo(
    () => filterPlaces(space.places, query, filters),
    [space.places, query, filters],
  );
  const pins = useMemo(() => items.filter(located), [items]);
  const ratings = useMemo(
    () => ratingsFor(space.placeReviews),
    [space.placeReviews],
  );
  const active = [
    filters.category === "전체" ? "" : filters.category,
    filters.visit === "전체" ? "" : filters.visit,
    space.members.find((m) => m.user_id === filters.author)?.nickname,
  ].filter(Boolean);
  function detail(p: Place) {
    setScreen({ type: "detail", id: p.id });
  }
  function close() {
    setScreen(null);
  }
  function apply(f: Filters, q = query) {
    setFilters(f);
    search(q);
    const filtered = filterPlaces(space.places, q, f);
    if (filtered.some(located)) setView(fitPlaces(filtered));
  }
  function saved(p: Place) {
    search("");
    setFilters(emptyFilters);
    if (located(p)) setView(fitPlaces([p]));
    detail(p);
  }
  const create = () => setScreen({ type: "edit" });
  return (
    <div className={css.page}>
      <div className={css.head}>
        <button
          className="icon-btn"
          onClick={leave}
          aria-label="데이트로 돌아가기"
        >
          <Icon name="left" />
        </button>
        <h1>맛집 지도</h1>
        <button className="primary" onClick={create}>
          <Icon name="plus" size={18} />
          맛집 저장
        </button>
      </div>
      <div className={css.bar}>
        <label>
          <svg
            aria-hidden="true"
            width="21"
            height="21"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
          >
            <circle cx="10" cy="10" r="6.7" />
            <path d="m15 15 6 6" />
          </svg>
          <input
            type="search"
            value={query}
            maxLength={80}
            onChange={(e) => apply(filters, e.target.value)}
            aria-label="저장한 맛집 검색"
            placeholder="저장한 장소, 지역, 메뉴"
          />
        </label>
        <button
          aria-pressed={!!active.length}
          onClick={() => setScreen({ type: "filter" })}
        >
          <Icon name="settings" size={17} />
          필터{active.length || ""}
        </button>
      </div>
      {!!active.length && (
        <div className={css.tags}>
          <span>{active.join(" · ")}</span>
          <button onClick={() => apply(emptyFilters)}>필터 해제</button>
        </div>
      )}
      <div className={css.tools}>
        <div className={css.tabs}>
          <button aria-pressed={!list} onClick={() => toggle(false)}>
            지도
          </button>
          <button aria-pressed={list} onClick={() => toggle(true)}>
            목록
          </button>
        </div>
        <button
          className={css.naver}
          onClick={() => setScreen({ type: "search" })}
        >
          네이버 지역 검색 <Icon name="right" size={16} />
        </button>
      </div>
      <div className={css.canvas} hidden={list}>
        <PlaceMap
          {...view}
          active={!list}
          onView={(center, zoom) => setView({ center, zoom })}
          places={pins}
          selectedId={current?.id}
          onSelect={detail}
        />
      </div>
      {!list && (
        <div className={css.jumps}>
          {Object.entries(cities).map(([city, center]) => (
            <button key={city} onClick={() => setView({ center, zoom: 13 })}>
              {city}
            </button>
          ))}
          <button
            onClick={() => {
              apply(emptyFilters, "");
              setView(fitPlaces(space.places));
            }}
          >
            <Icon name="date" size={16} />
            전체 핀
          </button>
        </div>
      )}
      <div className={css.title}>
        <h2>
          {query || active.length ? "검색 결과" : "저장한 곳"}{" "}
          <em>{items.length}</em>
        </h2>
        {!list && items.length > 3 && (
          <button className="link" onClick={() => toggle(true)}>
            목록 전체 보기
          </button>
        )}
      </div>
      {items.length === 0 ? (
        <div className={css.none}>
          {space.places.length ? (
            <>
              <p>조건에 맞는 장소가 없어요.</p>
              <button className="link" onClick={() => apply(emptyFilters, "")}>
                검색과 필터 초기화
              </button>
            </>
          ) : (
            <>
              <strong>우리의 첫 맛집은 어디일까요?</strong>
              <p>핀을 찍거나 네이버지도 링크를 붙여 넣어 보세요.</p>
              <button className="link" onClick={create}>
                첫 장소 저장하기
              </button>
            </>
          )}
        </div>
      ) : (
        (list ? items : items.slice(0, 3)).map((p) => {
          const m = space.members.find((m) => m.user_id === p.author_id);
          return (
            <button className={css.row} key={p.id} onClick={() => detail(p)}>
              <span className={m?.slot === 1 ? css.blue : css.violet}>
                <Face dog={m?.slot === 1} />
              </span>
              <span className={css.info}>
                <small>
                  {m?.nickname} · {p.category} {!located(p) && " · 위치 미지정"}
                </small>
                <strong>{p.name}</strong>
                {(p.address || p.menu) && <small>{p.address || p.menu}</small>}
              </span>
              <span className={css.status}>
                {ratings.has(p.id) && <b>★ {ratings.get(p.id)}</b>}
                {p.revisit
                  ? "또 가고 싶어요"
                  : p.visited_on
                    ? "다녀왔어요"
                    : "가고 싶어요"}
              </span>
            </button>
          );
        })
      )}
      <button
        className={css.archive}
        onClick={() => setScreen({ type: "archive" })}
      >
        <Icon name="trash" size={15} />
        내가 삭제한 장소
      </button>
      {screen?.type === "filter" && (
        <FilterDialog
          value={filters}
          query={query}
          apply={(v) => {
            apply(v);
            close();
          }}
          close={close}
        />
      )}
      {screen?.type === "archive" && <Archive close={close} />}
      {screen?.type === "search" && (
        <PlaceSearch initial={query} create={create} close={close} />
      )}
      {screen?.type === "edit" && (
        <PlaceEditor
          view={view}
          original={screen.original}
          saved={saved}
          close={() => (screen.original ? detail(screen.original) : close())}
        />
      )}
      {current && screen?.type === "detail" && (
        <PlaceDetail
          key={current.id}
          place={current}
          onClose={close}
          onEdit={() => setScreen({ type: "edit", original: current })}
          onPlan={() => setScreen({ type: "plan", id: current.id })}
        />
      )}
      {current && screen?.type === "plan" && (
        <AddPlan place={current} close={close} />
      )}
    </div>
  );
}
