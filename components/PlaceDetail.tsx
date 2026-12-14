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
import { Character } from "./Character";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import styles from "./PlaceDetail.module.css";

type Props = {
  place: Place;
  onClose: () => void;
  onEdit: () => void;
  onPlan: () => void;
};

function Avatar({ member }: { member: Member }) {
  return (
    <span className={styles.avatar} data-slot={member.slot} aria-hidden="true">
      <Character person={member.slot === 1 ? "won" : "yana"} action="smile" />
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

function Directions({ place, onEdit, onPlan }: Omit<Props, "onClose">) {
  const [expanded, setExpanded] = useState(false);
  const [origin, setOrigin] = useState("");
  const [copied, setCopied] = useState("");
  const [manual, setManual] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const saved = naverLink(place.naver_url);
  const web = naverWeb(place);
  const ready = canNavigate(place);
  const app = origin ? naverApp(place, origin) : null;
  const search = !ready;
  async function copy(value: string, label: string) {
    setManual("");
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label + " 복사 완료");
    } catch {
      setCopied("");
      setManual(value);
    }
  }

  return (
    <>
      <div className={styles.quick}>
        <a
          className={styles.map}
          href={app || web}
          target={!app ? "_blank" : undefined}
          rel="noopener noreferrer"
          aria-label={search ? "네이버지도에서 검색" : "네이버지도에서 열기"}
        >
          <Icon name="date" />
          {search ? "지도 검색" : "네이버지도"}
        </a>
        <button aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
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
        <button className={styles.plan} onClick={onPlan}>
          <Icon name="calendar" />
          데이트에 추가
        </button>
      </div>
      {expanded && (
        <div className={styles.routes}>
          {app && ready ? (
            <>
              <strong>네이버지도 앱에서 길찾기</strong>
              <div>
                {routes.map(([mode, name]) => (
                  <a
                    key={mode}
                    rel="noreferrer"
                    href={naverApp(place, origin, mode)}
                  >
                    {name}
                  </a>
                ))}
              </div>
              <a
                href="https://apps.apple.com/kr/app/id311867728"
                className={styles.install}
                target="_blank"
                rel="noopener noreferrer"
              >
                App Store에서 네이버지도 받기
              </a>
            </>
          ) : (
            <>
              <span>
                {place.lat == null
                  ? "길찾기를 이용하려면 지도에 목적지 핀을 지정해 주세요."
                  : "저장한 핀이 네이버지도 길찾기 지원 지역 밖에 있어요."}
              </span>
              <button className="link" onClick={onEdit}>
                위치 지정하기 <Icon name="right" size={16} />
              </button>
            </>
          )}
        </div>
      )}
      <div className={styles.tools}>
        <a href={web} target="_blank" rel="noopener noreferrer">
          웹 지도로 보기
        </a>
        {place.address && (
          <button onClick={() => copy(place.address, "주소")}>주소 복사</button>
        )}
        <button onClick={() => copy(place.name, "장소명")}>장소명 복사</button>
      </div>
      <small className={styles.hint}>
        {saved
          ? new URL(saved).hostname === "naver.me"
            ? "웹 지도는 저장한 단축 링크를 열어요. 이동한 페이지를 확인해 주세요."
            : "웹 지도는 저장한 네이버지도 링크를 열어요."
          : app && ready
            ? "앱에서는 저장한 핀이, 웹에서는 검색 결과가 열려요."
            : "검색 결과에서 지점과 주소를 확인해 주세요."}
      </small>
      {copied && (
        <p role="status" className="info">
          {copied}
        </p>
      )}
      {manual && (
        <Field label="자동 복사가 안 돼요. 아래 내용을 길게 눌러 복사해 주세요.">
          <input
            readOnly
            value={manual}
            onFocus={(e) => e.currentTarget.select()}
          />
        </Field>
      )}
    </>
  );
}

type Child = { place: Place; onClose: () => void };

function VisitEditor({
  place,
  hasReviews,
  onClose,
}: Child & { hasReviews: boolean }) {
  const { today, refresh } = useRoom();
  const [initial] = useState(place);
  const action = useAction();
  const stale = initial.revision !== place.revision;
  function commit(day: string | null, revisit: boolean) {
    if (stale || (!day && hasReviews)) return;
    void action.run(async () => {
      await updateVisit(initial, day, revisit);
      await refresh();
      onClose();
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
        <label className="check">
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
function ReviewEditor({ place, review, onClose }: ReviewProps) {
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
      onClose();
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
}: ReviewProps & { onArchived: () => void }) {
  const { uid, refresh, notify } = useRoom();
  const action = useAction();
  const mine = (review || place).author_id === uid;
  function remove() {
    if (!mine) return;
    void action.run(async () => {
      if (review) await removeReview(review);
      else await archivePlace(place);
      await refresh();
      if (review) onClose();
      else {
        onArchived();
        notify("장소를 삭제했어요. 데이트 기록은 그대로 남아 있어요.");
      }
    });
  }
  return (
    <Dialog
      title={review ? "내 후기를 삭제할까요?" : "이 장소를 삭제할까요?"}
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <div className="stack">
        <p>
          {review
            ? "내 별점과 후기만 삭제돼요. 지운 후기는 되돌릴 수 없어요."
            : "두 사람의 지도와 목록에서 사라져요. 데이트 동선과 앨범은 그대로 남고 후기는 장소와 함께 보관돼요."}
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
      ).map((p) => (
        <button
          key={p.id}
          onClick={() => {
            onClose();
            open({ type: "detail", id: p.id });
          }}
        >
          <span>
            <small>{pretty(p.start_day!, true)}</small>
            <strong>{p.title}</strong>
          </span>
          <span>
            <Icon name="album" size={17} /> 데이트 앨범{" "}
            <Icon name="right" size={16} />
          </span>
        </button>
      ))}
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

type Layer = "visit" | "review" | { remove: Place; review?: PlaceReview };

export function PlaceDetail({ place, onClose, onEdit, onPlan }: Props) {
  const { uid, space, refresh } = useRoom();
  const dialog = useRef<HTMLDialogElement>(null);
  const drag = useRef<{ id: number; y: number } | null>(null);
  const [layer, setLayer] = useState<Layer | null>(null);
  const action = useAction();
  const author = space.members.find((m) => m.user_id === place.author_id);
  const reviews = space.placeReviews.filter((r) => r.place_id === place.id);
  const mine = reviews.find((r) => r.author_id === uid);
  const average = ratingsFor(reviews).get(place.id);

  useEffect(() => {
    const el = dialog.current!;
    const previous = document.activeElement;
    const root = document.documentElement;
    const overflow = root.style.overflow;
    root.style.overflow = "hidden";
    el.showModal();
    return () => {
      el.close();
      root.style.overflow = overflow;
      if (previous instanceof HTMLElement && previous.isConnected)
        previous.focus({ preventScroll: true });
    };
  }, []);

  // Capturing only the header keeps the content below it scrollable.
  function start(e: PointerEvent<HTMLElement>) {
    if (
      !e.isPrimary ||
      e.button !== 0 ||
      (e.target as Element).closest("button")
    )
      return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { id: e.pointerId, y: e.clientY };
    dialog.current!.style.transition = "none";
  }
  function move(e: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (current?.id !== e.pointerId) return;
    dialog.current!.style.transform =
      "translateY(" + Math.max(0, e.clientY - current.y) + "px)";
  }
  function end(e: PointerEvent<HTMLElement>) {
    const current = drag.current;
    if (current?.id !== e.pointerId) return;
    drag.current = null;
    dialog.current!.style.transition = "";
    dialog.current!.style.transform = "";
    if (e.type === "pointerup" && e.clientY - current.y > 72) onClose();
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
        aria-label={place.name}
        onCancel={(e) => {
          e.preventDefault();
          onClose();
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
            onClose();
        }}
      >
        <header
          className={styles.handle}
          onPointerDown={start}
          onPointerMove={move}
          onPointerUp={end}
          onPointerCancel={end}
          onLostPointerCapture={end}
        >
          <span className={styles.category}>{place.category}</span>
          {place.visited_on ? (
            <span className={styles.visited}>
              <Icon name="check" size={15} />
              다녀왔어요
            </span>
          ) : (
            <span className={styles.wish}>
              <Icon name="heart" size={14} />
              가고 싶어요
            </span>
          )}
          <button className="icon-btn" aria-label="닫기" onClick={onClose}>
            <Icon name="close" />
          </button>
        </header>
        <div className={styles.content}>
          <div className={styles.title}>
            <h2>{place.name}</h2>
            {author && (
              <span>
                <Avatar member={author} />
                {author.nickname} 저장
              </span>
            )}
          </div>
          {place.address && <p className={styles.address}>{place.address}</p>}
          {place.lat == null && (
            <small className={styles.unplaced}>위치 미지정</small>
          )}
          <Directions place={place} onEdit={onEdit} onPlan={onPlan} />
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
          {place.visited_on ? (
            <div className={styles.visit}>
              <div>
                <strong>방문일 · {pretty(place.visited_on, true)}</strong>
                <button
                  className="link"
                  disabled={action.busy}
                  onClick={() => setLayer("visit")}
                >
                  방문일 수정
                </button>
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
          ) : (
            <button
              className={"secondary wide " + styles.mark}
              onClick={() => setLayer("visit")}
            >
              <Icon name="check" size={18} /> 다녀왔어요
            </button>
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
                      {me && (
                        <div>
                          <button
                            className="link"
                            onClick={() => setLayer("review")}
                          >
                            {review ? "후기 수정" : "후기 쓰기"}
                          </button>
                          {review && (
                            <button
                              className="link danger"
                              onClick={() =>
                                setLayer({ remove: place, review })
                              }
                            >
                              후기 삭제
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    {review?.menu && <small>추천 메뉴 · {review.menu}</small>}
                    {review?.body && <p className="preserve">{review.body}</p>}
                    {!review && !me && <small>아직 남긴 후기가 없어요.</small>}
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
            <button className="link" onClick={onEdit}>
              장소 수정
            </button>
            {uid === place.author_id && (
              <button
                className="link danger"
                onClick={() => setLayer({ remove: place })}
              >
                장소 삭제
              </button>
            )}
          </footer>
        </div>
      </dialog>
      {layer === "visit" && (
        <VisitEditor
          place={place}
          hasReviews={reviews.length > 0}
          onClose={closeLayer}
        />
      )}
      {layer === "review" && (
        <ReviewEditor place={place} review={mine} onClose={closeLayer} />
      )}
      {layer && typeof layer === "object" && (
        <DeleteConfirmation
          place={layer.remove}
          review={layer.review}
          onClose={closeLayer}
          onArchived={onClose}
        />
      )}
    </>
  );
}
