"use client";

import { showSheet } from "./dialogStack";
import { useLocale } from "./Language";
import { placeText, placeCount, placeMessage } from "../lib/placeMessages";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { searchMessages, usePlaceSearch, type SearchStatus } from "../lib/searchClient";
import type { SearchResult } from "../lib/localSearch";
import { validPoint } from "../lib/mapGeometry";
import type { Place } from "../lib/model";
import { naverSearch } from "../lib/naver";
import { matchPlace, nearbyDuplicate, normalize, type Point, type Viewport } from "../lib/places";
import { Face } from "./PlaceEntry";
import { PlaceMap } from "./PlaceMap";
import { useRoom } from "./room";
import { Icon } from "./ui";
import css from "./PlaceSearch.module.css";

type Props = {
  initialQuery: string;
  userId: string;
  places: Place[];
  savedHere?: Place[];
  close: () => void;
  onFilter: (q: string) => void;
  onSelect: (place: Place) => void;
  onPin: (point?: Point) => void;
};

function readRecent(key: string): string[] {
  try {
    const list = JSON.parse(localStorage.getItem(key) || "[]");
    if (Array.isArray(list))
      return list.filter((q) => typeof q === "string" && q.trim() && q.length <= 80).slice(0, 5);
  } catch {
    // Storage may be unavailable in a private browser session.
  }
  return [];
}

export function SearchHeading({ item }: { item: SearchResult }) {
  const tr = placeText(useLocale().lang);
  return (
    <div>
      <div className={css.source}>
        <small>{tr("네이버 지역 검색")}</small>
        {item.link && (
          <a href={item.link} target="_blank" rel="noreferrer">
            {tr("원문 보기 ↗")}
          </a>
        )}
      </div>
      <h3>{item.title}</h3>
      <small>{item.roadAddress || item.address}</small>
    </div>
  );
}

function SearchPreview({
  item,
  active,
  onPin,
}: {
  item: SearchResult & Point;
  active: boolean;
  onPin: Props["onPin"];
}) {
  const tr = placeText(useLocale().lang);
  const origin = useMemo(() => ({ lat: item.lat, lng: item.lng }), [item.lat, item.lng]);
  const [pan, setPan] = useState<{ item: SearchResult; view: Viewport }>();
  const view = pan?.item === item ? pan.view : { center: origin, zoom: 17 };
  const [available, setAvailable] = useState(false);
  return (
    <section className={css.preview} hidden={!active}>
      <SearchHeading item={item} />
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
        <strong>{tr("지도에서 저장할 위치를 눌러 주세요")}</strong>
        <p>{tr("검색 결과는 저장하지 않아요. 직접 누른 위치만 등록 화면으로 가져와요.")}</p>
      </div>
      {!available && (
        <button className="link" onClick={() => onPin()}>
          {tr("지도에서 직접 등록")}
        </button>
      )}
    </section>
  );
}

export function SearchResults({
  results,
  status,
  onChoose,
}: {
  results: SearchResult[];
  status: SearchStatus;
  onChoose: (item: SearchResult & Point, button: HTMLButtonElement) => void;
}) {
  const { lang } = useLocale();
  const tr = placeText(lang);
  return (
    <section aria-label={tr("네이버 지역 검색 결과")} className={css.results}>
      <div className={css.row}>
        <h3>{tr("네이버 지역 검색 결과")}</h3>
        <a
          href="https://www.ncloud.com/product/applicationService/NAVERAPIHUB"
          target="_blank"
          rel="noreferrer"
        >
          {tr("NAVER 오픈 API ↗")}
        </a>
      </div>
      <p role="status" className={css.message}>
        {status !== "idle" && !results.length && placeMessage(lang, searchMessages[status])}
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
                aria-label={item.title + " " + tr("위치 확인")}
                onClick={(event) => onChoose(item, event.currentTarget)}
              >
                {info}
                <span>
                  <Icon name="date" size={17} /> {tr("위치 확인")}
                </span>
              </button>
            ) : (
              info
            )}
            {item.link && (
              <a href={item.link} target="_blank" rel="noreferrer">
                {tr("원문 보기 ↗")}
              </a>
            )}
          </article>
        );
      })}
    </section>
  );
}

export function PlaceSearch(props: Props) {
  // Reset in-flight requests and transient results on account changes.
  return <SearchDialog key={props.userId} {...props} />;
}

function SearchDialog({ initialQuery, userId, places, savedHere = places, close, onFilter, onSelect, onPin }: Props) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const key = "saitnal:place-search:" + userId;
  const { space } = useRoom();
  const modal = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const previous = useRef<HTMLButtonElement | null>(null);
  const { status, results, search: request, reset } = usePlaceSearch();
  const [recent, setRecent] = useState<string[]>([]);
  const [value, setValue] = useState(initialQuery);
  const [naver, setNaver] = useState(false);
  const [selection, select] = useState<{
    item: SearchResult & Point;
    active: boolean;
  }>();
  const preview = selection?.active;
  const query = value.trim();
  const saved = useMemo(
    () => savedHere.filter((p) => !p.archived_at && (!query || matchPlace(p, query))),
    [savedHere, query],
  );

  useLayoutEffect(() => {
    const dialog = modal.current!;
    setRecent(readRecent(key));
    const release = showSheet(dialog);
    input.current?.focus({ preventScroll: true });
    return () => {
      release();
    };
  }, [key]);

  useLayoutEffect(() => {
    if (preview) modal.current?.querySelector("button")?.focus({ preventScroll: true });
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
    if (query) updateRecent([query, ...recent.filter((q) => q !== query)].slice(0, 5));
  }
  function change(next: string) {
    setValue(next);
    if (next.trim() === query) return;
    reset();
    select(undefined);
    setNaver(false);
    if (panel.current) panel.current.scrollTop = 0;
  }

  function search() {
    if (!query) return;
    input.current?.blur();
    setNaver(true);
    if (panel.current) panel.current.scrollTop = 0;
    if (status !== "idle" && status !== "failure") return;
    remember();
    void request(query);
  }

  const back = () => (preview ? select({ ...selection, active: false }) : close());
  const web = (
    <a className={css.web} href={naverSearch(query)} target="_blank" rel="noreferrer">
      {tr("네이버지도에서 검색")} <Icon name="arrow" size={16} />
    </a>
  );
  return (
    <dialog
      ref={modal}
      className={css.modal}
      aria-label={tr("장소 검색")}
      onClick={(e) => {
        if (e.target !== e.currentTarget) return;
        const r = e.currentTarget.getBoundingClientRect();
        if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
          back();
      }}
      onCancel={(event) => {
        event.preventDefault();
        back();
      }}
    >
      <header className={css.header}>
        <button onClick={back} aria-label={preview ? tr("검색 결과로 돌아가기") : tr("닫기")}>
          <Icon name="left" /> {preview && tr("검색 결과로 돌아가기")}
        </button>
        {!preview && <h2>{tr("장소 검색")}</h2>}
        {preview ? (
          <button aria-label={tr("닫기")} onClick={close}>
            <Icon name="close" />
          </button>
        ) : (
          <button onClick={() => onPin()}>
            <Icon name="date" size={16} /> {tr("직접 핀 찍기")}
          </button>
        )}
      </header>
      {/* Reuse a single map across this result list. It sleeps behind the list. */}
      {selection && <SearchPreview {...selection} onPin={onPin} />}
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
              aria-label={tr("장소 검색어")}
              placeholder={tr("맛집, 카페 또는 지역")}
              maxLength={80}
              autoComplete="off"
              enterKeyHint="search"
              value={value}
              onChange={(event) => change(event.target.value)}
            />
            {value && (
              <button
                type="button"
                aria-label={tr("검색어 지우기")}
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
            {tr("네이버 검색")}
          </button>
        </form>
        <div className={css.panel} ref={panel}>
          {!naver ? (
            <>
              {!query && !!recent.length && (
                <section>
                  <div className={css.row}>
                    <h3>{tr("최근 검색어")}</h3>
                    <button
                      aria-label={tr("최근 검색어 전체 삭제")}
                      onClick={() => updateRecent([])}
                    >
                      {tr("전체 삭제")}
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
                        aria-label={term + " " + tr("삭제")}
                        onClick={() => updateRecent(recent.filter((q) => q !== term))}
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
                    {tr("저장한 장소")} <b>{saved.length}</b>
                  </h3>
                  {!!saved.length && (
                    <button
                      aria-label={t(
                        "저장한 장소 " + saved.length + "곳 목록 보기",
                        "Открыть список · " + placeCount(saved.length),
                      )}
                      onClick={() => {
                        remember();
                        onFilter(query);
                      }}
                    >
                      {tr("목록 보기")} <Icon name="right" size={14} />
                    </button>
                  )}
                </div>
                {!saved.length && (
                  <p className={css.hint}>
                    {query
                      ? tr("저장한 장소에 없어요. 네이버 검색으로 찾아보세요.")
                      : tr("첫 장소를 검색해 우리 지도에 담아 보세요.")}
                  </p>
                )}
                {saved.slice(0, 5).map((p) => {
                  const owner = space.members.find((m) => m.user_id === p.author_id);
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
                          {[owner?.nickname, tr(p.category), p.menu, p.address]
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
                {tr(
                  "이름, 메뉴, 지역으로 찾아보세요. 네이버 검색을 누르면 입력한 검색어만 네이버에 전달돼요.",
                )}
              </p>
            </>
          ) : (
            <>
              <div className={css.row}>
                <button onClick={() => setNaver(false)}>
                  <Icon name="left" size={15} />{" "}
                  {t("저장한 장소 " + saved.length + "곳", "Наши места · " + saved.length)}
                </button>
                {web}
              </div>
              <SearchResults
                results={results}
                status={status}
                onChoose={(item, button) => {
                  const existing = nearbyDuplicate(places, {
                    name: item.title, address: item.roadAddress || item.address,
                    lat: item.lat, lng: item.lng, naver_url: "",
                  });
                  if (existing && normalize(existing.name) === normalize(item.title) &&
                    (!existing.address || !item.roadAddress ||
                     [item.address, item.roadAddress].some(a => normalize(a) === normalize(existing.address)))) {
                    onSelect(existing);
                    return;
                  }
                  previous.current = button;
                  select({ item, active: true });
                }}
              />
              {status === "failure" && (
                <button className="primary wide" onClick={search}>
                  {tr("다시 검색")}
                </button>
              )}
              {!results.length && status !== "loading" && (
                <button className="secondary wide" onClick={() => onPin()}>
                  <Icon name="date" size={18} /> {tr("지도에서 직접 등록")}
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
