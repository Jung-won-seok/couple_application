"use client";

import { useLocale } from "./Language";
import { placeText, placeMessage } from "../lib/placeMessages";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { changePreview, startPreview } from "../lib/importLocation";
import type { SearchResult } from "../lib/localSearch";
import { sameView } from "../lib/mapGeometry";
import type { Place } from "../lib/model";
import { parseNaverShare, type NaverImport } from "../lib/naver";
import type { Point } from "../lib/places";
import { usePlaceSearch } from "../lib/searchClient";
import { PlaceMap } from "./PlaceMap";
import { SearchHeading, SearchResults } from "./PlaceSearch";
import { useRoom } from "./room";
import { Icon, Notice } from "./ui";
import css from "./PlaceImport.module.css";

export function linkedPlace(
  places: Place[],
  source: NaverImport | null,
  except?: string,
) {
  if (!source?.url) return;
  return places.find(
    (p) =>
      !p.archived_at &&
      p.id !== except &&
      (p.naver_url === source.url ||
        (source.placeId &&
          p.naver_url &&
          parseNaverShare(p.naver_url)?.placeId === source.placeId)),
  );
}

type Props = {
  active: boolean;
  onDuplicate?: (place: Place) => void;
  onContinue: (source: NaverImport, pickLocation: boolean) => void;
  onCancel: () => void;
};

// Share the result heading with ordinary search, but keep its immediate
// tap-to-open behavior separate from this deliberate two-step selection.
function ImportPreview({
  item,
  active,
  confirm,
  manual,
}: {
  item: SearchResult & Point;
  active: boolean;
  confirm: (point: Point) => void;
  manual: () => void;
}) {
  const tr = placeText(useLocale().lang);
  const [state, dispatch] = useReducer(changePreview, item, startPreview);
  const [ready, setReady] = useState(false);
  const [settled, setSettled] = useState(false);
  const dragging = useRef(false);
  const section = useRef<HTMLElement>(null);
  const { view, origin, point, before } = state;
  const adjusting = !!before;
  const available = active && ready && settled;
  const pinView = { center: point ?? origin, zoom: view.zoom };

  // Keep a single map for the result list. Going back, including to the
  // same branch, always clears its unconfirmed selection and gesture state.
  useLayoutEffect(() => {
    dragging.current = false;
    dispatch({ type: "reset", origin: item });
    if (active) section.current?.focus({ preventScroll: true });
  }, [item, active]);

  return (
    <section
      ref={section}
      className={css.preview}
      aria-label={tr("가져올 장소 위치 선택")}
      tabIndex={-1}
      hidden={!active}
    >
      <SearchHeading item={item} />
      <div className={css.map}>
        <PlaceMap
          {...view}
          active={active}
          picking
          marker={adjusting ? undefined : point ? "temporary" : "search"}
          originalPoint={adjusting ? origin : point ?? origin}
          places={[]}
          locate={false}
          onSelect={() => {}}
          onReady={setReady}
          onSettledChange={(value) => {
            if (value) dragging.current = false;
            setSettled(value);
          }}
          onDragStart={() => {
            dragging.current = adjusting;
          }}
          onPick={(point) => dispatch({ type: "tap", point })}
          onView={(center, zoom) =>
            dispatch({
              type: "view",
              view: { center, zoom },
              dragged: dragging.current,
            })
          }
        />
        {!adjusting && ready && !sameView(view, pinView) && (
          <button
            type="button"
            className={css.recenter}
            disabled={!settled}
            onClick={() =>
              dispatch({ type: "view", view: pinView, dragged: false })
            }
          >
            <Icon name="date" size={16} />
            {point ? tr("선택한 위치 보기") : tr("검색 위치 보기")}
          </button>
        )}
      </div>
      <p role="status" className={css.guide}>
        {adjusting
          ? tr("흐린 핀은 검색 위치예요. 지도를 움직여 가운데 핀을 맞춰 주세요.")
          : point
            ? tr("분홍 핀이 직접 고른 위치예요. 지도에서 다시 고를 수 있어요.")
            : tr("초록 핀은 검색 위치예요. 지도에서 원하는 곳을 누르거나 위치를 조정해 주세요.")}
      </p>
      <div className={css.confirm}>
        <button
          type="button"
          className="primary"
          disabled={!available || !point}
          onClick={() => available && point && confirm(point)}
        >
          <Icon name="check" size={18} /> {tr("이 위치로 선택")}
        </button>
        {ready ? (
          <button
            type="button"
            className="link"
            disabled={!available}
            onClick={() => dispatch({ type: adjusting ? "cancel" : "adjust" })}
          >
            {adjusting ? tr("조정 취소") : tr("위치 조정")}
          </button>
        ) : (
          <button type="button" className="link" onClick={manual}>
            {tr("지도에서 직접 등록")}
          </button>
        )}
      </div>
    </section>
  );
}

export function PlaceImport({
  active,
  onDuplicate,
  onContinue,
  onCancel,
}: Props) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space } = useRoom();
  const input = useRef<HTMLTextAreaElement>(null);
  const section = useRef<HTMLDivElement>(null);
  const clipboard = useRef(0);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const [raw, setRaw] = useState("");
  const [review, setReview] = useState(false);
  const [query, setQuery] = useState("");
  const [candidate, setCandidate] = useState<SearchResult & Point>();
  const [showMap, setShowMap] = useState(false);
  const { search, results, status, reset } = usePlaceSearch();
  const source = useMemo(() => parseNaverShare(raw), [raw]);
  const duplicate = useMemo(
    () => linkedPlace(space.places, source),
    [space.places, source],
  );
  const preview = !!candidate && showMap;
  const loading = status === "loading";
  const invalidQuery = /:\/\/|naver\.me\/|[<>\\]/i.test(query);

  useLayoutEffect(() => {
    if (!active) return;
    const dialog = section.current?.closest("dialog");
    if (dialog) dialog.scrollTop = 0;
  }, [active, review, preview]);
  useEffect(() => {
    return () => {
      clipboard.current++;
    };
  }, []);

  function change(value: string) {
    clipboard.current++;
    setReading(false);
    setError("");
    setRaw(value);
  }
  async function paste() {
    const token = ++clipboard.current;
    setReading(true);
    try {
      const value = await navigator.clipboard.readText();
      if (token !== clipboard.current) return;
      if (!value.trim() || value.length > 4096) {
        setError("네이버지도에서 장소 링크를 다시 복사해 주세요.");
      } else {
        change(value);
      }
    } catch {
      if (token === clipboard.current) {
        setError("입력칸을 길게 눌러 ‘붙여넣기’를 선택해 주세요.");
        input.current?.focus();
      }
    } finally {
      if (token === clipboard.current) setReading(false);
    }
  }
  function check() {
    if (!source) return;
    input.current?.blur();
    if (source.point) return onContinue(source, false);
    setQuery(source.query);
    setReview(true);
    if (source.query) void search(source.query);
    else reset();
  }
  // Only the user's shared text and their manually selected point go into
  // the editor. The search response is never spread into a saved record.
  function proceed(point?: Point, manual = false) {
    if (!source) return;
    if (loading) reset();
    setCandidate(undefined);
    setShowMap(false);
    const typed =
      !invalidQuery && query.trim() !== source.query ? query.trim() : "";
    onContinue(
      { ...source, name: source.name || typed, point: point ?? null },
      manual,
    );
  }
  if (!active) return null;
  const invalid = !!raw.trim() && !source;
  return (
    <div className={css.panel} ref={section}>
      {!review || !source ? (
        <>
          <p className={css.intro}>
            {tr("네이버지도에서 복사한 공유 링크를 붙여넣어 주세요. 이름과 주소도 함께 넣으면 더 쉽게 찾을 수 있어요.")}
          </p>
          <div className={css.entry}>
            <textarea
              ref={input}
              aria-label={tr("네이버지도 공유 링크 또는 텍스트")}
              aria-invalid={invalid}
              autoCapitalize="off"
              autoComplete="off"
              autoCorrect="off"
              spellCheck={false}
              rows={4}
              placeholder={tr("[네이버 지도]\n장소명과 주소\nhttps://naver.me/…")}
              value={raw}
              onChange={(e) => change(e.target.value)}
            />
            <div className={css.row}>
              <button className="link" disabled={reading} onClick={paste}>
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.7"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  aria-hidden="true"
                >
                  <path d="M8 5H5v16h14V5h-3M8 3h8v4H8zM9 12h6m-6 4h4" />
                </svg>
                {reading ? tr("읽는 중…") : tr("붙여넣기")}
              </button>
              {raw && (
                <button
                  className="link"
                  onClick={() => {
                    change("");
                    input.current?.focus();
                  }}
                >
                  <Icon name="close" size={15} /> {tr("입력 지우기")}
                </button>
              )}
            </div>
          </div>
          <Notice
            text={
              placeMessage(lang, error) ||
              (invalid ? tr("지원하는 네이버지도 링크 한 개만 넣어 주세요.") : "")
            }
          />
          {source && (
            <div className={css.hint} role="status">
              {source.point ? (
                <>
                  <Icon name="date" size={18} /> {tr("링크에 핀 위치가 있어요.")}
                </>
              ) : source.query ? (
                <span>
                  {t("장소를 확인하면 ", "При проверке в NAVER уйдёт только запрос ")}
                  <strong>{t("‘" + source.query + "’", "«" + source.query + "»")}</strong>
                  {t("만 네이버에서 검색해요.", ".")}
                </span>
              ) : (
                <span>
                  {tr("이 링크에서 위치를 확인할 수 없어요. 다음 화면에서 검색하거나 핀을 찍어 주세요.")}
                </span>
              )}
            </div>
          )}
          {duplicate && onDuplicate && (
            <div className={css.duplicate}>
              <p>{tr("이미 저장한 링크예요.")}</p>
              <button className="link" onClick={() => onDuplicate(duplicate)}>
                {t(duplicate.name + " 보기", "Открыть «" + duplicate.name + "»")} <Icon name="right" size={14} />
              </button>
            </div>
          )}
          <div className={css.actions}>
            <button className="secondary" onClick={onCancel}>
              {tr("취소")}
            </button>
            <button
              className="primary"
              disabled={!source || reading}
              onClick={check}
            >
              {tr("장소 확인하기")} <Icon name="arrow" size={16} />
            </button>
          </div>
        </>
      ) : (
        <>
          <div className={css.row}>
            <button
              className="link"
              onClick={() => {
                if (preview) setShowMap(false);
                else {
                  if (loading) reset();
                  setCandidate(undefined);
                  setReview(false);
                }
              }}
            >
              <Icon name="left" size={16} />
              {preview ? tr("다른 장소 선택") : tr("다른 링크 입력")}
            </button>
            {source.url && (
              <a
                href={source.url}
                className="link"
                rel="noreferrer"
                target="_blank"
              >
                {tr("원본 링크 ↗")}
              </a>
            )}
          </div>
          {candidate && (
            <ImportPreview
              item={candidate}
              active={preview}
              confirm={(point) => proceed(point)}
              manual={() => proceed(undefined, true)}
            />
          )}
          {!preview && (
            <>
              <p className={css.intro}>
                {source.name && <strong>{source.name} · </strong>}
                {loading
                  ? tr("장소 정보를 확인하고 있어요.")
                  : results.length
                    ? tr("원하는 지점을 고른 뒤 지도에서 위치를 확인해 주세요.")
                    : tr("링크만으로 정확한 위치를 알 수 없어요. 장소를 검색하거나 직접 핀을 찍어 주세요.")}
              </p>
              <form
                className={css.query}
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!loading && !invalidQuery) {
                    e.currentTarget.querySelector("input")?.blur();
                    void search(query);
                  }
                }}
              >
                <input
                  aria-label={tr("장소 검색어")}
                  type="search"
                  aria-invalid={invalidQuery}
                  placeholder={tr("지역과 장소명")}
                  autoComplete="off"
                  enterKeyHint="search"
                  maxLength={80}
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setCandidate(undefined);
                    reset();
                  }}
                />
                {loading ? (
                  <button
                    key="cancel"
                    type="button"
                    className="secondary"
                    onClick={(event) => {
                      event.preventDefault();
                      reset();
                    }}
                  >
                    {tr("검색 취소")}
                  </button>
                ) : (
                  <button
                    key="search"
                    type="submit"
                    className="primary"
                    disabled={
                      invalidQuery ||
                      !query.trim() ||
                      (status !== "idle" && status !== "failure")
                    }
                  >
                    {status === "failure" ? tr("다시 검색") : tr("네이버 검색")}
                  </button>
                )}
              </form>
              {invalidQuery && (
                <Notice text={tr("링크 대신 장소 이름과 지역을 입력해 주세요.")} />
              )}
              {loading ? (
                <div
                  className={css.loading}
                  role="status"
                  aria-label={tr("네이버 검색 중")}
                />
              ) : (
                status !== "idle" && (
                  <SearchResults
                    results={results}
                    status={status}
                    onChoose={(item) => {
                      setCandidate(item);
                      setShowMap(true);
                    }}
                  />
                )
              )}
              <div className={css.manual}>
                <button
                  className="secondary"
                  onClick={() => proceed(undefined, true)}
                >
                  <Icon name="date" size={17} /> {tr("지도에서 직접 지정")}
                </button>
                <button className="link" onClick={() => proceed()}>
                  {tr("목록에만 등록")}
                </button>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
