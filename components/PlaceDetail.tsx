"use client";

import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from "react";
import type { Member, Place, PlaceReview } from "../lib/model";
import { koreaDay, pretty } from "../lib/calendar";
import { canNavigate, naverApp, naverLink, naverWeb } from "../lib/naver";
import {
  archivePlace,
  removeReview,
  saveReview,
  updateVisit,
} from "../lib/placeActions";
import { ratingsFor } from "../lib/places";
import { Face } from "./PlaceEntry";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import styles from "./PlaceDetail.module.css";

type Stage = 1 | 2 | 3;
type Props = {
  place: Place;
  onClose: () => void;
  onEdit: () => void;
  onPlan: () => void;
  onMove?: () => void;
  onArchived?: (place: Place) => void;
  initialStage?: Stage;
  confirmation?: string;
  onSheetHeight?: (height: number) => void;
};

function Avatar({ member }: { member: Member }) {
  return (
    <span className={styles.avatar} data-slot={member.slot} aria-hidden="true">
      <Face dog={member.slot === 1} />
    </span>
  );
}

function Star({ selected = true }: { selected?: boolean }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill={selected ? "currentColor" : "none"}
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 2.3 15.2 8.4 22 9.5 17 14.4 18.2 21.2 12 18 5.8 21.2 7 14.4 2 9.5 8.8 8.4Z" />
    </svg>
  );
}

const routes = [
  ["transit", "대중교통"],
  ["walk", "도보"],
  ["car", "자동차"],
] as const;

function CopyButton({ text, label }: { text: string; label: string }) {
  const [status, setStatus] = useState<"copied" | "manual" | null>(null);
  useEffect(() => {
    if (status !== "copied") return;
    const timer = window.setTimeout(() => setStatus(null), 2200);
    return () => window.clearTimeout(timer);
  }, [status]);
  return (
    <>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setStatus("copied");
          } catch {
            setStatus("manual");
          }
        }}
        aria-live="polite"
      >
        <Icon name={status === "copied" ? "check" : "cards"} size={17} />
        {status === "copied" ? "복사 완료" : label}
      </button>
      {status === "manual" && (
        <Field label="길게 눌러 직접 복사해 주세요.">
          <input
            readOnly
            value={text}
            onFocus={(e) => e.currentTarget.select()}
          />
        </Field>
      )}
    </>
  );
}

function WebTools({ place }: { place: Place }) {
  return (
    <div className={styles.tools}>
      <a href={naverWeb(place)} target="_blank" rel="noopener noreferrer">
        웹 지도로 보기 <Icon name="right" size={14} />
      </a>
      <CopyButton
        key={place.address || place.name}
        text={place.address || place.name}
        label={place.address ? "주소 복사" : "장소명 복사"}
      />
    </div>
  );
}

function Directions({
  place,
  onMove,
  onPlan,
  onVisit,
}: Pick<Props, "place" | "onPlan"> & {
  onVisit: () => void;
  onMove: () => void;
}) {
  const [panel, setPanel] = useState<"routes" | "fallback" | null>(null);
  const [origin, setOrigin] = useState("");
  const pending = useRef<number | undefined>(undefined);
  useEffect(() => {
    setOrigin(window.location.origin);
    // Cancel the fallback if the external app opened successfully.
    const cancel = () => window.clearTimeout(pending.current);
    document.addEventListener("visibilitychange", cancel);
    document.addEventListener("pointerdown", cancel);
    document.addEventListener("keydown", cancel);
    window.addEventListener("pagehide", cancel);
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", cancel);
      document.removeEventListener("pointerdown", cancel);
      document.removeEventListener("keydown", cancel);
      window.removeEventListener("pagehide", cancel);
    };
  }, []);
  function watchLaunch() {
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => {
      if (document.visibilityState === "visible") setPanel("fallback");
    }, 1200);
  }
  const ready = canNavigate(place);
  const app = origin && naverApp(place, origin);
  return (
    <>
      <div className={styles.quick}>
        <button aria-haspopup="dialog" onClick={() => setPanel("routes")}>
          <svg
            width="21"
            height="21"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="m13.4 2.6 8 8a2 2 0 0 1 0 2.8l-8 8a2 2 0 0 1-2.8 0l-8-8a2 2 0 0 1 0-2.8l8-8a2 2 0 0 1 2.8 0Z" />
            <path d="M9 15v-3a1 1 0 0 1 1-1h6m-2.6-2.6L16 11l-2.6 2.6" />
          </svg>
          길찾기
        </button>
        <a
          className={styles.map}
          href={app || naverWeb(place)}
          target={!app ? "_blank" : undefined}
          rel="noopener noreferrer"
          onClick={app ? watchLaunch : undefined}
          aria-label={ready ? "네이버지도에서 열기" : "네이버지도에서 검색"}
        >
          <Icon name="date" />
          네이버지도
        </a>
        <button className={styles.plan} onClick={onPlan}>
          <Icon name="calendar" />
          데이트에 추가
        </button>
        <button onClick={onVisit} data-visited={!!place.visited_on}>
          <Icon name="check" />
          {place.visited_on ? "방문일 수정" : "방문 완료"}
        </button>
      </div>
      {panel && (
        <Dialog
          title={panel === "routes" ? "길찾기" : "앱이 열리지 않았나요?"}
          onClose={() => {
            window.clearTimeout(pending.current);
            setPanel(null);
          }}
        >
          <div className={styles.routes}>
            <strong>{place.name}</strong>
            {panel === "routes" ? (
              ready && origin ? (
                <nav aria-label="네이버지도 앱에서 길찾기">
                  {routes.map(([mode, name]) => (
                    <a
                      key={mode}
                      rel="noreferrer"
                      href={naverApp(place, origin, mode)}
                      onClick={watchLaunch}
                    >
                      {name}
                    </a>
                  ))}
                </nav>
              ) : (
                <>
                  <p>
                    {place.lat == null
                      ? "길찾기를 이용하려면 지도에 목적지 핀을 지정해 주세요."
                      : "저장한 핀이 네이버지도 길찾기 지원 지역 밖에 있어요."}
                  </p>
                  <button className="link" onClick={onMove}>
                    위치 지정하기 <Icon name="right" size={16} />
                  </button>
                </>
              )
            ) : (
              <p>웹 지도를 열거나 아래 내용을 복사해 찾아보세요.</p>
            )}
            <WebTools place={place} />
            <small>
              {naverLink(place.naver_url)
                ? "웹 지도는 저장한 링크를 열어요. 도착할 위치를 확인해 주세요."
                : "웹 지도에서는 검색 결과에서 목적지를 선택해 주세요."}
            </small>
            <a
              href="https://apps.apple.com/kr/app/id311867728"
              className={styles.install}
              target="_blank"
              rel="noopener noreferrer"
            >
              App Store에서 네이버지도 받기
            </a>
          </div>
        </Dialog>
      )}
    </>
  );
}

type Child = { place: Place; onClose: () => void };

function VisitEditor({
  place,
  hasReviews,
  onClose,
  onSaved,
}: Child & { hasReviews: boolean; onSaved: (day: string | null) => void }) {
  const { today, refresh } = useRoom();
  const [initial] = useState(place);
  const action = useAction();
  const stale = initial.revision !== place.revision;
  function commit(day: string | null, revisit: boolean) {
    if (stale || (!day && hasReviews)) return;
    void action.run(async () => {
      await updateVisit(initial, day, revisit);
      await refresh();
      onSaved(day);
    });
  }
  return (
    <Dialog
      title={initial.visited_on ? "방문일 수정" : "다녀왔어요"}
      confirmDiscard
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          commit(String(fields.get("day")), fields.has("revisit"));
        }}
      >
        <Field label="방문일">
          <input
            name="day"
            type="date"
            max={today}
            required
            defaultValue={initial.visited_on || today}
          />
        </Field>
        <label className={"check " + styles.revisit}>
          <input
            type="checkbox"
            name="revisit"
            defaultChecked={initial.revisit}
          />{" "}
          또 가고 싶어요
        </label>
        <Notice
          text={
            stale
              ? "방문 정보가 변경됐어요. 닫았다가 다시 열어 주세요."
              : action.error
          }
        />
        <button className="primary" disabled={action.busy || stale}>
          방문 기록 저장
        </button>
        {initial.visited_on &&
          (hasReviews ? (
            <small>후기가 남아 있으면 방문 기록을 해제할 수 없어요.</small>
          ) : (
            <button
              className="link"
              type="button"
              disabled={action.busy || stale}
              onClick={() => {
                if (
                  window.confirm(
                    "방문일과 재방문 표시를 지우고 ‘가고 싶어요’로 되돌릴까요?",
                  )
                )
                  commit(null, false);
              }}
            >
              가고 싶어요로 되돌리기
            </button>
          ))}
      </form>
    </Dialog>
  );
}

type ReviewProps = Child & { review?: PlaceReview };
function ReviewEditor({
  place,
  review,
  onClose,
  onSaved,
}: ReviewProps & { onSaved: () => void }) {
  const { refresh } = useRoom();
  const [initial] = useState(review);
  const [rating, setRating] = useState(initial?.rating || 0);
  const action = useAction();
  const stale =
    initial?.id !== review?.id ||
    initial?.revision !== review?.revision ||
    !place.visited_on;
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (stale || !rating) return;
    const fields = new FormData(e.currentTarget);
    void action.run(async () => {
      await saveReview(place, initial, {
        rating,
        body: String(fields.get("body") || "").trim(),
        menu: String(fields.get("menu") || "").trim(),
      });
      await refresh();
      onSaved();
    });
  }
  return (
    <Dialog
      title={initial ? "후기 수정" : "후기 쓰기"}
      confirmDiscard
      dirty={rating !== (initial?.rating || 0)}
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <form className="stack" onSubmit={submit}>
        <div className={styles.score} role="group" aria-label="별점">
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              type="button"
              key={value}
              aria-label={value + "점"}
              aria-pressed={value === rating}
              onClick={() => setRating(value)}
            >
              <Star selected={value <= rating} />
            </button>
          ))}
          <small aria-live="polite">
            {rating
              ? "내 별점 " + rating + "점"
              : "별을 눌러 점수를 골라 주세요."}
          </small>
        </div>
        <Field label="추천 메뉴">
          <input
            name="menu"
            maxLength={120}
            defaultValue={initial?.menu}
            placeholder="추천하고 싶은 메뉴가 있나요?"
          />
        </Field>
        <Field label="한 줄 후기">
          <textarea
            name="body"
            rows={3}
            maxLength={300}
            defaultValue={initial?.body}
            placeholder="함께 먹은 순간을 남겨 보세요."
          />
        </Field>
        <Notice
          text={
            stale
              ? "다른 기기에서 기록이 변경됐어요. 다시 열어 확인해 주세요."
              : action.error
          }
        />
        <button className="primary" disabled={action.busy || !rating || stale}>
          후기 저장
        </button>
      </form>
    </Dialog>
  );
}

function DeleteConfirmation({
  place,
  review,
  onClose,
  onArchived,
}: ReviewProps & Pick<Props, "onArchived">) {
  const { uid, refresh, notify } = useRoom();
  const action = useAction();
  const mine = (review || place).author_id === uid;
  function remove() {
    if (!mine) return;
    void action.run(async () => {
      if (review) {
        await removeReview(review);
        await refresh();
        onClose();
      } else {
        await archivePlace(place);
        // The archive RPC returns a boolean and increments the revision once.
        // Undo must be available even when the subsequent refresh is slow.
        if (onArchived) onArchived({ ...place, revision: place.revision + 1 });
        else {
          onClose();
          notify("장소를 삭제했어요. 데이트 기록은 그대로 남아 있어요.");
        }
        await refresh();
      }
    });
  }
  return (
    <Dialog
      title={
        review ? "내 후기를 삭제할까요?" : "‘" + place.name + "’ 삭제할까요?"
      }
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <div className="stack">
        <p>
          {review
            ? "내 별점과 후기만 삭제돼요. 지운 후기는 되돌릴 수 없어요."
            : "우리 지도와 목록에서 사라져요. 데이트 기록과 사진은 그대로 남고, 후기도 장소와 함께 복구할 수 있어요."}
        </p>
        <Notice text={action.error} />
        <div className={styles.confirm}>
          <button
            className="secondary"
            disabled={action.busy}
            onClick={onClose}
          >
            취소
          </button>
          <button
            className="primary"
            disabled={action.busy || !mine}
            onClick={remove}
          >
            삭제하기
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function Connections({ place, onClose }: Child) {
  const { space, open, today } = useRoom();
  const [more, setMore] = useState(false);
  const plans = space.plans.filter(
    (p) =>
      p.kind === "date" &&
      p.start_day &&
      p.stops.some((s) => s.place_id === place.id),
  );
  if (!plans.length) return null;
  const past = plans
    .filter((p) => p.end_day && p.end_day < today)
    .sort((a, b) => b.end_day!.localeCompare(a.end_day!));
  const next = plans
    .filter((p) => !p.end_day || p.end_day >= today)
    .sort((a, b) => a.start_day!.localeCompare(b.start_day!));
  return (
    <section className={styles.connections}>
      <h3>연결된 데이트</h3>
      {(more
        ? [...past, ...next]
        : [...past.slice(0, 3), ...next.slice(0, 1)]
      ).map((p) => {
        return (
          <div key={p.id} className={styles.date}>
            <button
              onClick={() => {
                onClose();
                open({ type: "detail", id: p.id });
              }}
            >
              <small>{pretty(p.start_day!, true)}</small>
              <strong>
                {p.title} <Icon name="right" size={15} />
              </strong>
            </button>
            <button
              onClick={() => {
                onClose();
                const photos = space.mediaLoaded
                  ? space.media.filter((m) => m.plan_id === p.id)
                  : [];
                if (photos.length) {
                  open({
                    type: "media",
                    media: photos[0],
                    ids: photos.map((m) => m.id),
                    returnPlanId: p.id,
                  });
                } else {
                  // The date panel loads this date's full album on demand.
                  open({ type: "detail", id: p.id });
                }
              }}
            >
              <Icon name="album" size={17} /> 데이트 앨범
            </button>
          </div>
        );
      })}
      {(past.length > 3 || next.length > 1) && (
        <button
          className="link"
          aria-expanded={more}
          onClick={() => setMore(!more)}
        >
          {more ? "접기" : "연결된 데이트 모두 보기"}
        </button>
      )}
    </section>
  );
}

type Layer =
  "visit" | "review" | "more" | { remove: Place; review?: PlaceReview };

function MoreActions({
  place,
  onClose,
  onEdit,
  onMove,
  onDelete,
  onBucket,
}: Pick<Props, "place" | "onClose" | "onEdit" | "onMove"> & {
  onDelete: () => void;
  onBucket: () => void;
}) {
  const { uid } = useRoom();
  return (
    <Dialog title="장소 관리" onClose={onClose}>
      <div className={styles.more}>
        <button onClick={onEdit}>
          <Icon name="settings" /> 장소 정보 수정
        </button>
        <button onClick={onMove || onEdit}>
          <Icon name="date" />{" "}
          {place.lat == null ? "핀 위치 지정" : "핀 위치 변경"}
        </button>
        <button onClick={onBucket}>
          <Icon name="flag" /> 버킷리스트에 추가
        </button>
        <CopyButton text={naverWeb(place)} label="공유 링크 복사" />
        {!naverLink(place.naver_url) && (
          <small>네이버지도 검색 링크를 복사해요.</small>
        )}
        <CopyButton text={place.name} label="장소명 복사" />
        {uid === place.author_id && (
          <button className="danger" onClick={onDelete}>
            <Icon name="trash" /> 장소 삭제
          </button>
        )}
      </div>
    </Dialog>
  );
}

export function PlaceDetail({
  place,
  onClose,
  onEdit,
  onPlan,
  onMove,
  onArchived,
  initialStage = 1,
  confirmation,
  onSheetHeight,
}: Props) {
  const { uid, space, refresh, open, today } = useRoom();
  const dialog = useRef<HTMLDialogElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y: number; height: number } | null>(null);
  const [stage, setStage] = useState<Stage>(initialStage);
  const [feedback, setFeedback] = useState(confirmation ?? "");
  const [layer, setLayer] = useState<Layer | null>(null);
  const action = useAction();
  const author = space.members.find((m) => m.user_id === place.author_id);
  const reviews = space.placeReviews.filter((r) => r.place_id === place.id);
  const mine = reviews.find((r) => r.author_id === uid);
  const average = ratingsFor(reviews).get(place.id);
  const heightChanged = useRef(onSheetHeight);
  useEffect(() => {
    if (!feedback) return;
    const timer = window.setTimeout(() => setFeedback(""), 3200);
    return () => window.clearTimeout(timer);
  }, [feedback]);
  useEffect(() => {
    heightChanged.current = onSheetHeight;
  }, [onSheetHeight]);

  useEffect(() => {
    const el = dialog.current!;
    const top = summary.current!;
    const previous = document.activeElement;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    el.showModal();

    // Recalculate for long names, text scaling, rotation and safe area changes.
    let timer: number;
    function measure() {
      el.style.setProperty("--peek", top.offsetHeight + "px");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (!drag.current) heightChanged.current?.(el.offsetHeight);
      }, 70);
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(top);
    observer.observe(el);

    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      heightChanged.current?.(0);
      el.close();
      root.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);

  function resize(next: Stage) {
    if (next === 1 && content.current) content.current.scrollTop = 0;
    setStage(next);
  }

  function dismiss() {
    const el = dialog.current!;
    if (el.dataset.closing) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !el.animate) {
      onClose();
      return;
    }
    el.dataset.closing = "true";
    const exit = el.animate(
      [{ transform: "translateY(0)" }, { transform: "translateY(100%)" }],
      { duration: 145, easing: "ease-in", fill: "forwards" },
    );
    exit.onfinish = () => {
      if (dialog.current === el && el.isConnected) onClose();
    };
  }

  // Only the header captures movement. The content scrolls independently.
  function start(e: PointerEvent<HTMLElement>) {
    if (
      !e.isPrimary ||
      e.button !== 0 ||
      (e.target as Element).closest("button")
    )
      return;
    const el = dialog.current!;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, y: e.clientY, height: el.offsetHeight };
    el.dataset.dragging = "true";
  }
  function move(e: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (current?.id !== e.pointerId) return;
    const height = current.height - (e.clientY - current.y);
    dialog.current!.style.height = Math.max(64, height) + "px";
  }
  function end(e: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (current?.id !== e.pointerId) return;
    drag.current = null;
    const el = dialog.current!;
    delete el.dataset.dragging;
    el.style.height = "";
    if (e.type !== "pointerup") return;
    const dy = e.clientY - current.y;
    if (dy < -38) resize(stage === 1 ? 2 : 3);
    if (dy > 48) {
      if (stage === 1) dismiss();
      else resize(stage === 3 ? 2 : 1);
    }
  }

  function toggleRevisit() {
    if (!place.visited_on) return;
    void action.run(async () => {
      await updateVisit(place, place.visited_on, !place.revisit);
      await refresh();
    });
  }
  const closeLayer = () => setLayer(null);
  const facts = [
    ["대표 메뉴", place.menu],
    ["가격대", place.price],
    ["메모", place.memo],
  ].filter(([, value]) => value);
  return (
    <>
      <dialog
        ref={dialog}
        className={styles.sheet}
        data-stage={stage}
        aria-label={place.name}
        onCancel={(e) => {
          if (e.target !== e.currentTarget) return;
          e.preventDefault();
          dismiss();
        }}
        onClick={(e) => {
          if (e.target !== e.currentTarget) return;
          const rect = e.currentTarget.getBoundingClientRect();
          if (
            e.clientY < rect.top ||
            e.clientY > rect.bottom ||
            e.clientX < rect.left ||
            e.clientX > rect.right
          )
            dismiss();
        }}
      >
        <div className={styles.summary} ref={summary}>
          <header
            className={styles.handle}
            onPointerDown={start}
            onPointerMove={move}
            onPointerUp={end}
            onPointerCancel={end}
            onLostPointerCapture={end}
          >
            <div className={styles.row}>
              <span className={styles.category}>{place.category}</span>
              {place.visited_on ? (
                <span className={styles.visited} key={place.visited_on}>
                  {place.revisit ? <Star /> : <Icon name="check" size={15} />}
                  {place.revisit ? "또 가고 싶어요" : "다녀왔어요"}
                </span>
              ) : (
                <span className={styles.wish}>
                  <Icon name="heart" size={14} /> 가고 싶어요
                </span>
              )}
              {average && (
                <span
                  className={styles.average}
                  aria-label={"평균 " + average + "점"}
                >
                  <Star /> {average}
                </span>
              )}
              <button aria-haspopup="dialog" onClick={() => setLayer("more")}>
                더보기
              </button>
              <button className="icon-btn" aria-label="닫기" onClick={dismiss}>
                <Icon name="close" />
              </button>
            </div>
            <div className={styles.title}>
              <h2>{place.name}</h2>
              {author && (
                <span>
                  <Avatar member={author} />
                  {author.nickname} 저장
                </span>
              )}
            </div>
          </header>
          <Directions
            place={place}
            onMove={onMove || onEdit}
            onPlan={onPlan}
            onVisit={() => setLayer("visit")}
          />
          <div className={styles.expand}>
            {stage > 1 && <button onClick={() => resize(1)}>접기</button>}
            <button
              aria-expanded={stage > 1}
              onClick={() => resize(stage === 2 ? 3 : 2)}
            >
              {stage === 1
                ? "상세 보기"
                : stage === 2
                  ? "전체 보기"
                  : "작게 보기"}
              <Icon name="right" size={16} />
            </button>
          </div>
        </div>
        {feedback && (
          <div className={styles.prompt} role="status">
            <span>
              <Icon name="check" size={17} /> {feedback}
            </span>
          </div>
        )}
        <div className={styles.content} ref={content} inert={stage === 1}>
          {place.visited_on && !mine && (
            <button
              className={"secondary wide " + styles.reviewAction}
              onClick={() => setLayer("review")}
            >
              <Star /> 후기 쓰기
            </button>
          )}
          {place.address && <p className={styles.address}>{place.address}</p>}
          {place.lat == null && (
            <button className="link" onClick={onMove || onEdit}>
              위치 미지정 · 지도에 핀 찍기 <Icon name="right" size={16} />
            </button>
          )}
          <WebTools place={place} />
          {facts.length > 0 && (
            <dl className={styles.facts}>
              {facts.map(([label, value]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ))}
            </dl>
          )}
          {place.visited_on && (
            <div className={styles.visit}>
              <div>
                <strong>방문일 · {pretty(place.visited_on, true)}</strong>
              </div>
              <button
                aria-pressed={place.revisit}
                className={styles.again}
                disabled={action.busy}
                onClick={toggleRevisit}
              >
                <Icon name="heart" size={17} /> 또 가고 싶어요
              </button>
              <Notice text={action.error} />
            </div>
          )}
          {place.visited_on && (
            <section className={styles.reviews}>
              <div className={styles.heading}>
                <h3>우리의 후기</h3>
                {average && (
                  <span>
                    <Star /> 평균 {average}점
                  </span>
                )}
              </div>
              {space.members.map((member) => {
                const review = reviews.find(
                  (r) => r.author_id === member.user_id,
                );
                const me = uid === member.user_id;
                return (
                  <article key={member.user_id} data-slot={member.slot}>
                    <div className={styles.byline}>
                      <Avatar member={member} />
                      <strong>{member.nickname}</strong>
                      {review && (
                        <span>
                          <Star /> {review.rating}점
                        </span>
                      )}
                      {me && review && (
                        <div>
                          <button
                            className="link"
                            onClick={() => setLayer("review")}
                          >
                            후기 수정
                          </button>
                          <button
                            className="link danger"
                            onClick={() => setLayer({ remove: place, review })}
                          >
                            후기 삭제
                          </button>
                        </div>
                      )}
                    </div>
                    {review?.menu && <small>추천 메뉴 · {review.menu}</small>}
                    {review?.body && <p className="preserve">{review.body}</p>}
                    {!review && <small>아직 남긴 후기가 없어요.</small>}
                  </article>
                );
              })}
            </section>
          )}
          <Connections place={place} onClose={onClose} />
          <footer className={styles.management}>
            <small>
              저장일 · {pretty(koreaDay(new Date(place.created_at)), true)}
            </small>
            {stage === 3 && (
              <button className="link" onClick={onEdit}>
                장소 정보 수정
              </button>
            )}
          </footer>
        </div>
      </dialog>
      {layer === "more" && (
        <MoreActions
          place={place}
          onEdit={onEdit}
          onMove={onMove}
          onClose={closeLayer}
          onDelete={() => setLayer({ remove: place })}
          onBucket={() => {
            onClose();
            open({
              type: "edit",
              kind: "date",
              bucket: true,
              day: today,
              presetPlaces: [place],
            });
          }}
        />
      )}
      {layer === "visit" && (
        <VisitEditor
          place={place}
          hasReviews={reviews.length > 0}
          onSaved={(day) => {
            closeLayer();
            setFeedback(
              day ? "방문을 기록했어요" : "가고 싶은 곳으로 옮겼어요",
            );
            if (day && stage === 1) resize(2);
            if (content.current) content.current.scrollTop = 0;
          }}
          onClose={closeLayer}
        />
      )}
      {layer === "review" && (
        <ReviewEditor
          place={place}
          review={mine}
          onClose={closeLayer}
          onSaved={() => {
            closeLayer();
            if (content.current) content.current.scrollTop = 0;
            setFeedback("후기를 저장했어요");
          }}
        />
      )}
      {layer && typeof layer === "object" && (
        <DeleteConfirmation
          place={layer.remove}
          review={layer.review}
          onClose={closeLayer}
          onArchived={onArchived}
        />
      )}
    </>
  );
}
