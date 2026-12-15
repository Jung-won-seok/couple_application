"use client";

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { db } from "../lib/db";
import type { SearchResult } from "../lib/localSearch";
import { validPoint } from "../lib/mapGeometry";
import type { Place } from "../lib/model";
import { naverSearch } from "../lib/naver";
import { matchPlace, type Point, type Viewport } from "../lib/places";
import { Face } from "./PlaceEntry";
import { PlaceMap } from "./PlaceMap";
import { useRoom } from "./room";
import { Icon } from "./ui";
import css from "./PlaceSearch.module.css";

type Props = {
  initialQuery: string;
  userId: string;
  places: Place[];
  close: () => void;
  onFilter: (q: string) => void;
  onSelect: (place: Place) => void;
  onPin: (point?: Point) => void;
};

const messages = {
  keys: "지금은 네이버 검색을 사용할 수 없어요. 네이버지도에서 검색하거나 직접 등록해 주세요.",
  quota: "네이버 검색 한도에 도달했어요. 지도에 직접 핀을 찍을 수 있어요.",
  session: "검색하려면 다시 로그인해 주세요.",
  failure: "검색 결과를 불러오지 못했어요. 연결을 확인하고 다시 시도해 주세요.",
  loading: "네이버에서 찾고 있어요…",
  ready: "검색 결과가 없어요. 지역명과 상호명을 함께 입력해 보세요.",
};
type Status = "idle" | keyof typeof messages;

function readRecent(key: string): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(list))
      return list
        .filter((q) => typeof q === "string" && q.trim() && q.length <= 80)
        .slice(0, 5);
  } catch {
    // Storage may be unavailable in a private browser session.
  }
  return [];
}

function Preview({
  item,
  active,
  onPin,
}: {
  item: SearchResult & Point;
  active: boolean;
  onPin: Props["onPin"];
}) {
  const origin = useMemo(
    () => ({ lat: item.lat, lng: item.lng }),
    [item.lat, item.lng],
  );
  const [pan, setPan] = useState<{ item: SearchResult; view: Viewport }>();
  const view = pan?.item === item ? pan.view : { center: origin, zoom: 17 };
  const [available, setAvailable] = useState(false);
  return (
    <section className={css.preview} hidden={!active}>
      <div>
        <div className={css.source}>
          <small>네이버 지역 검색</small>
          {item.link && (
            <a href={item.link} target="_blank" rel="noreferrer">
              원문 보기 ↗
            </a>
          )}
        </div>
        <h3>{item.title}</h3>
        <small>{item.roadAddress || item.address}</small>
      </div>
      <div className={css.map}>
        <PlaceMap
          {...view}
          active={active}
          picking
          marker="search"
          originalPoint={origin}
          places={[]}
          onSelect={() => {}}
          onView={(center, zoom) => setPan({ item, view: { center, zoom } })}
          locate={false}
          onReady={setAvailable}
          // The search marker and viewport are never sent to the editor.
          onPick={({ lat, lng }) => onPin({ lat, lng })}
        />
      </div>
      <div className={css.note}>
        <strong>지도에서 저장할 위치를 눌러 주세요</strong>
        <p>
          네이버 검색 결과는 자동 저장할 수 없어요. 위치를 고른 뒤 장소 이름을
          직접 적어 주세요.
        </p>
      </div>
      {!available && (
        <button className="link" onClick={() => onPin()}>
          지도에서 직접 등록
        </button>
      )}
    </section>
  );
}

export function PlaceSearch(props: Props) {
  // Reset in-flight requests and transient results on account changes.
  return <SearchDialog key={props.userId} {...props} />;
}

function SearchDialog({
  initialQuery,
  userId,
  places,
  close,
  onFilter,
  onSelect,
  onPin,
}: Props) {
  const key = "saitnal:place-search:" + userId;
  const { space } = useRoom();
  const modal = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  const control = useRef<AbortController | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [value, setValue] = useState(initialQuery);
  const [status, setStatus] = useState<Status>("idle");
  const [naver, setNaver] = useState(false);
  const [results, setResults] = useState<SearchResult[]>([]);
  const [selection, select] = useState<{
    item: SearchResult & Point;
    active: boolean;
  }>();
  const preview = selection?.active;
  const query = value.trim();
  const saved = useMemo(
    () =>
      places.filter((p) => !p.archived_at && (!query || matchPlace(p, query))),
    [places, query],
  );

  // Match Dialog's scroll lock phase when switching from the add sheet.
  useEffect(() => {
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = old;
    };
  }, []);

  useLayoutEffect(() => {
    const dialog = modal.current!;
    const viewport = window.visualViewport;
    const resize = () => {
      if (viewport)
        dialog.style.setProperty("--visible-height", viewport.height + "px");
    };
    setRecent(readRecent(key));
    resize();
    viewport?.addEventListener("resize", resize);
    dialog.showModal();
    input.current?.focus({ preventScroll: true });
    return () => {
      control.current?.abort();
      viewport?.removeEventListener("resize", resize);
      dialog.close();
    };
  }, [key]);

  useLayoutEffect(() => {
    if (preview)
      modal.current?.querySelector("button")?.focus({ preventScroll: true });
    else {
      previous.current?.focus({ preventScroll: true });
      previous.current = null;
    }
  }, [preview]);

  function updateRecent(next: string[]) {
    setRecent(next);
    try {
      if (next.length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
    } catch {
      // Searches still work in memory when the user blocks storage.
    }
  }
  function remember() {
    if (query)
      updateRecent([query, ...recent.filter((q) => q !== query)].slice(0, 5));
  }
  function change(next: string) {
    setValue(next);
    if (next.trim() === query) return;
    control.current?.abort();
    control.current = null;
    setStatus("idle");
    select(undefined);
    setResults([]);
    setNaver(false);
    if (panel.current) panel.current.scrollTop = 0;
  }

  async function search() {
    if (!query) return;
    input.current?.blur();
    setNaver(true);
    if (panel.current) panel.current.scrollTop = 0;
    if (control.current || (status !== "idle" && status !== "failure")) return;
    remember();
    const controller = new AbortController();
    control.current = controller;
    setStatus("loading");
    const timeout = window.setTimeout(() => {
      controller.abort();
      control.current = null;
      setStatus("failure");
    }, 12000);
    const stopTimer = () => window.clearTimeout(timeout);
    controller.signal.addEventListener("abort", stopTimer, { once: true });
    try {
      const {
        data: { session },
      } = await db().auth.getSession();
      if (controller.signal.aborted) return;
      if (!session) return setStatus("session");
      const response = await fetch("/api/places/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + session.access_token,
        },
        body: JSON.stringify({ query }),
        cache: "no-store",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (response.status === 503) return setStatus("keys");
      if (response.status === 429) return setStatus("quota");
      if (response.status === 401 || response.status === 403)
        return setStatus("session");
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!Array.isArray(data.items)) throw new Error();
      if (!controller.signal.aborted) {
        setResults(data.items);
        setStatus("ready");
      }
    } catch {
      if (!controller.signal.aborted) setStatus("failure");
    } finally {
      stopTimer();
      if (control.current === controller) control.current = null;
    }
  }

  const back = () =>
    preview ? select({ ...selection, active: false }) : close();
  const web = (
    <a
      className={css.web}
      href={naverSearch(query)}
      target="_blank"
      rel="noreferrer"
    >
      네이버지도에서 검색 <Icon name="arrow" size={16} />
    </a>
  );
  return (
    <dialog
      ref={modal}
      className={css.modal}
      aria-label="장소 검색"
      onCancel={(event) => {
        event.preventDefault();
        back();
      }}
    >
      <header className={css.header}>
        <button
          onClick={back}
          aria-label={preview ? "검색 결과로 돌아가기" : "닫기"}
        >
          <Icon name="left" /> {preview && "검색 결과로 돌아가기"}
        </button>
        {!preview && <h2>장소 검색</h2>}
        {preview ? (
          <button aria-label="닫기" onClick={close}>
            <Icon name="close" />
          </button>
        ) : (
          <button onClick={() => onPin()}>
            <Icon name="date" size={16} /> 직접 핀 찍기
          </button>
        )}
      </header>
      {/* Reuse a single map across this result list. It sleeps behind the list. */}
      {selection && <Preview {...selection} onPin={onPin} />}
      <div className={css.search} hidden={!!preview}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void search();
          }}
        >
          <div className={css.field}>
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              stroke="currentColor"
              strokeWidth="2"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="10" cy="10" r="7" />
              <path d="M15 15l6 6" strokeLinecap="round" />
            </svg>
            <input
              ref={input}
              type="search"
              aria-label="장소 검색어"
              placeholder="맛집, 카페 또는 지역"
              maxLength={80}
              autoComplete="off"
              enterKeyHint="search"
              value={value}
              onChange={(event) => change(event.target.value)}
            />
            {value && (
              <button
                type="button"
                aria-label="검색어 지우기"
                onClick={() => {
                  change("");
                  input.current?.focus();
                }}
              >
                <Icon name="close" size={18} />
              </button>
            )}
          </div>
          <button
            type="submit"
            className="primary"
            disabled={!query || (naver && status === "loading")}
          >
            네이버 검색
          </button>
        </form>
        <div className={css.panel} ref={panel}>
          {!naver ? (
            <>
              {!query && !!recent.length && (
                <section>
                  <div className={css.row}>
                    <h3>최근 검색어</h3>
                    <button
                      aria-label="최근 검색어 전체 삭제"
                      onClick={() => updateRecent([])}
                    >
                      전체 삭제
                    </button>
                  </div>
                  {recent.map((term) => (
                    <div className={css.recent} key={term}>
                      <button
                        onClick={() => {
                          change(term);
                          input.current?.focus();
                        }}
                      >
                        <Icon name="clock" size={16} />
                        <span>{term}</span>
                      </button>
                      <button
                        aria-label={term + " 삭제"}
                        onClick={() =>
                          updateRecent(recent.filter((q) => q !== term))
                        }
                      >
                        <Icon name="close" size={17} />
                      </button>
                    </div>
                  ))}
                </section>
              )}
              <section>
                <div className={css.row}>
                  <h3>
                    저장한 장소 <b>{saved.length}</b>
                  </h3>
                  {!!saved.length && (
                    <button
                      aria-label={
                        "저장한 장소 " + saved.length + "곳 목록 보기"
                      }
                      onClick={() => {
                        remember();
                        onFilter(query);
                      }}
                    >
                      목록 보기 <Icon name="right" size={14} />
                    </button>
                  )}
                </div>
                {!saved.length && (
                  <p className={css.hint}>
                    {query
                      ? "저장한 장소에 없어요. 네이버 검색으로 찾아보세요."
                      : "첫 장소를 검색해 우리 지도에 담아 보세요."}
                  </p>
                )}
                {saved.slice(0, 5).map((p) => {
                  const owner = space.members.find(
                    (m) => m.user_id === p.author_id,
                  );
                  return (
                    <button
                      className={css.place}
                      key={p.id}
                      onClick={() => {
                        remember();
                        onSelect(p);
                      }}
                    >
                      <span data-dog={owner?.slot === 1}>
                        <Face dog={owner?.slot === 1} />
                      </span>
                      <span>
                        <strong>{p.name}</strong>
                        <small>
                          {[owner?.nickname, p.category, p.menu, p.address]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </span>
                      <Icon name="right" size={16} />
                    </button>
                  );
                })}
              </section>
              <p className={css.hint}>
                이름, 메뉴, 지역으로 찾아보세요. 네이버 검색을 누르면 입력한
                검색어만 네이버에 전달돼요.
              </p>
            </>
          ) : (
            <>
              <div className={css.row}>
                <button onClick={() => setNaver(false)}>
                  <Icon name="left" size={15} /> 저장한 장소 {saved.length}곳
                </button>
                {web}
              </div>
              <section
                aria-label="네이버 지역 검색 결과"
                className={css.results}
              >
                <div className={css.row}>
                  <h3>네이버 지역 검색 결과</h3>
                  <a
                    href="https://www.ncloud.com/product/applicationService/NAVERAPIHUB"
                    target="_blank"
                    rel="noreferrer"
                  >
                    NAVER 오픈 API ↗
                  </a>
                </div>
                <p role="status" className={css.message}>
                  {status !== "idle" && !results.length && messages[status]}
                </p>
                {results.map((item, index) => {
                  const info = (
                    <span>
                      <strong>{item.title}</strong>
                      {item.category && <small>{item.category}</small>}
                      {item.roadAddress && <span>{item.roadAddress}</span>}
                      {item.address && <span>{item.address}</span>}
                      {item.description && <span>{item.description}</span>}
                    </span>
                  );
                  return (
                    <article key={index}>
                      {validPoint(item) ? (
                        <button
                          aria-label={item.title + " 위치 확인"}
                          onClick={(event) => {
                            previous.current = event.currentTarget;
                            select({ item, active: true });
                          }}
                        >
                          {info}
                          <span>
                            <Icon name="date" size={17} /> 위치 확인
                          </span>
                        </button>
                      ) : (
                        info
                      )}
                      {item.link && (
                        <a href={item.link} target="_blank" rel="noreferrer">
                          원문 보기 ↗
                        </a>
                      )}
                    </article>
                  );
                })}
              </section>
              {status === "failure" && (
                <button className="primary wide" onClick={search}>
                  다시 검색
                </button>
              )}
              {!results.length && status !== "loading" && (
                <button className="secondary wide" onClick={() => onPin()}>
                  <Icon name="date" size={18} /> 지도에서 직접 등록
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
