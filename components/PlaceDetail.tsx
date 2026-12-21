"use client";

import { showSheet } from "./dialogStack";
import { useLocale } from "./Language";
import { placeText, placeMessage } from "../lib/placeMessages";
import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import type { Member, Place, PlaceReview } from "../lib/model";
import { koreaDay, pretty } from "../lib/calendar";
import { PlaceConnections } from "./PlaceConnections";
import { MediaTile } from "./MediaTile";
import gallery from "./PlaceGallery.module.css";
import { PlaceGallery } from "./PlaceGallery";
import { photosForPlace } from "../lib/placeLinks";
import { previewPath } from "../lib/album";
import { useSignedUrl } from "./useSignedUrl";
import { archivePlace, removeReview, saveReview, recordVisit, updateVisit } from "../lib/placeActions";
import { Face } from "./PlaceEntry";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import styles from "./PlaceDetail.module.css";

type Stage = 1 | 2 | 3;
type Props = {
  place: Place;
  onClose: () => void;
  onVisited?: (id: string) => void;
  onEdit: () => void;
  onPlan?: () => void;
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

type Child = { place: Place; onClose: () => void };

type ReviewProps = Child & { review?: PlaceReview };
function ReviewEditor({ place, review, onClose, onSaved }: ReviewProps & { onSaved: () => void }) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space, refresh } = useRoom();
  const [initial] = useState(review);
  const [visitBase] = useState(place);
  const [rating, setRating] = useState(initial?.rating || 0);
  const first = !visitBase.visited_on;
  const [again, setAgain] = useState(false);
  const [selected, select] = useState<string[]>([]);
  const [limit, setLimit] = useState(24);
  const [body, setBody] = useState(initial?.body ?? "");
  const [menu,setMenu] = useState(initial?.menu ?? "");
  const existing = new Set(space.placeMedia.filter(l => l.place_id === place.id).map(l => l.media_id));
  const choices = first ? space.media.filter(m => !existing.has(m.id)) : [];
  const dates = first ? space.plans.filter(p => p.kind === "date" && p.start_day)
    .sort((a,b) => b.start_day!.localeCompare(a.start_day!)) : [];
  const action = useAction();
  const stale =
    initial?.id !== review?.id ||
    initial?.revision !== review?.revision ||
    (!visitBase.visited_on && visitBase.revision !== place.revision) ||
    (!!visitBase.visited_on && !place.visited_on);
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (stale || (!first && !rating && !body.trim())) return;
    const fields = new FormData(e.currentTarget);
    void action.run(async () => {
      if (first) {
        await recordVisit(visitBase, {
          visited: String(fields.get("visited")), again,
          stars: rating || null, impression: body.trim(), dish: menu.trim(),
          date_key: String(fields.get("plan") || "") || null, media_keys: selected,
        });
      } else {
        await saveReview(place, initial, { rating: rating || null, body: body.trim(), menu: menu.trim() });
      }
      await refresh();
      onSaved();
    });
  }
  return (
    <Dialog
      title={first ? tr("다녀왔어요") : initial ? tr("후기 수정") : tr("후기 쓰기")}
      confirmDiscard
      dirty={again || !!selected.length || rating !== (initial?.rating || 0) || body !== (initial?.body ?? "")}
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <form className="stack" onSubmit={submit}>
        {!visitBase.visited_on && (
          <Field label={t("방문일", "Дата посещения")}>
            <input type="date" name="visited" required defaultValue={koreaDay()} max={koreaDay()} />
          </Field>
        )}
        {first && (
          <>
            <button type="button" className={styles.again} aria-pressed={again} onClick={() => setAgain(!again)}>
              {again ? "★ " : "☆ "}{tr("또 가고 싶어요")}
            </button>
            <Field label={t("함께한 데이트 (선택)", "Свидание (необязательно)")}>
              <select name="plan" defaultValue="">
                <option value="">{t("기존 연결 유지", "Сохранить текущие связи")}</option>
                {dates.map(p => <option key={p.id} value={p.id}>{p.start_day} · {p.title}</option>)}
              </select>
            </Field>
            <details className={styles.visitMedia}>
              <summary>{t("사진·영상 연결", "Добавить фото и видео")} · {selected.length}</summary>
              {choices.length === 0 && <p>{t("새로 연결할 항목이 없어요.", "Нет новых фото или видео.")}</p>}
              <div className={gallery.picker}>
                {choices.slice(0, limit).map(m => (
                  <MediaTile key={m.id} item={m} open={() => {}} selecting selected={selected.includes(m.id)}
                    select={() => select(ids => ids.includes(m.id) ? ids.filter(id => id !== m.id) : [...ids,m.id])} />
                ))}
              </div>
              {choices.length > limit && <button type="button" className="link" onClick={() => setLimit(limit+24)}>
                {t("더 보기", "Показать ещё")}
              </button>}
            </details>
          </>
        )}
        <div className={styles.score} role="group" aria-label={tr("별점")}>
          {[1, 2, 3, 4, 5].map((value) => (
            <button
              type="button"
              key={value}
              aria-label={t(value + "점", value + " из 5")}
              aria-pressed={value === rating}
              onClick={() => setRating(rating === value ? 0 : value)}
            >
              <Star selected={value <= rating} />
            </button>
          ))}
          <small aria-live="polite">
            {rating
              ? t("내 별점 " + rating + "점", "Моя оценка — " + rating + " из 5")
              : tr("별을 눌러 점수를 골라 주세요.")}
          </small>
        </div>
        <Field label={tr("추천 메뉴")}>
          <input
            name="menu"
            maxLength={120}
            value={menu}
            onChange={e=>setMenu(e.target.value)}
            placeholder={tr("추천하고 싶은 메뉴가 있나요?")}
          />
        </Field>
        <Field label={tr("한 줄 후기")}>
          <textarea
            name="body"
            rows={3}
            maxLength={300}
            value={body}
            onChange={e => setBody(e.target.value)}
            placeholder={tr("함께 먹은 순간을 남겨 보세요.")}
          />
        </Field>
        {menu.trim() && !rating && !body.trim() && (
          <p role="status">{t("추천 메뉴와 함께 후기나 별점을 남겨 주세요.", "Добавь отзыв или оценку к блюду.")}</p>
        )}
        <Notice
          text={
            stale ? tr("다른 기기에서 기록이 변경됐어요. 다시 열어 확인해 주세요.") : action.error
          }
        />
        <button className="primary" disabled={action.busy || ((!first || !!menu.trim()) && !rating && !body.trim()) || stale}>
          {first ? t("방문 기록 저장", "Сохранить визит") : tr("후기 저장")}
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
  const { lang, t } = useLocale();
  const tr = placeText(lang);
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
          notify(tr("장소를 삭제했어요. 데이트 기록은 그대로 남아 있어요."));
        }
        await refresh();
      }
    });
  }
  return (
    <Dialog
      title={
        review
          ? tr("내 후기를 삭제할까요?")
          : t("‘" + place.name + "’ 삭제할까요?", "Удалить «" + place.name + "»?")
      }
      onClose={() => {
        if (!action.busy) onClose();
      }}
    >
      <div className="stack">
        <p>
          {review
            ? tr("내 별점과 후기만 삭제돼요. 지운 후기는 되돌릴 수 없어요.")
            : tr(
                "우리 지도와 목록에서 사라져요. 데이트 기록과 사진은 그대로 남고, 후기도 장소와 함께 복구할 수 있어요.",
              )}
        </p>
        <Notice text={action.error} />
        <div className={styles.confirm}>
          <button className="secondary" disabled={action.busy} onClick={onClose}>
            {tr("취소")}
          </button>
          <button className="primary" disabled={action.busy || !mine} onClick={remove}>
            {tr("삭제하기")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

type Layer = "review" | "more" | { remove: Place; review?: PlaceReview };

function MoreActions({
  place,
  onClose,
  onEdit,
  onMove,
  onDelete,
  onPlan,
}: Pick<Props, "place" | "onClose" | "onEdit" | "onMove" | "onPlan"> & {
  onDelete: () => void;
}) {
  const tr = placeText(useLocale().lang);
  const { uid } = useRoom();
  return (
    <Dialog title={tr("장소 관리")} onClose={onClose}>
      <div className={styles.more}>
        <button onClick={onEdit}>
          <Icon name="settings" /> {tr("정보 수정")}
        </button>
        <button onClick={onMove || onEdit}>
          <Icon name="date" /> {place.lat == null ? tr("핀 위치 지정") : tr("핀 위치 수정")}
        </button>
        {onPlan && (
          <button onClick={onPlan}>
            <Icon name="calendar" /> {tr("데이트 동선에 추가")}
          </button>
        )}
        {uid === place.author_id && (
          <button className="danger" onClick={onDelete}>
            <Icon name="trash" /> {tr("장소 삭제")}
          </button>
        )}
      </div>
    </Dialog>
  );
}

export function PlaceDetail({
  place,
  onVisited,
  onClose,
  onEdit,
  onPlan,
  onMove,
  onArchived,
  initialStage = 1,
  confirmation,
  onSheetHeight,
}: Props) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { uid, space, refresh } = useRoom();
  const flag = useAction();
  const dialog = useRef<HTMLDialogElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y: number; height: number } | null>(null);
  const [stage, setStage] = useState<Stage>(initialStage);
  const [feedback, setFeedback] = useState(confirmation ?? "");
  const [layer, setLayer] = useState<Layer | null>(null);
  const author = space.members.find((m) => m.user_id === place.author_id);
  const reviews = space.placeReviews.filter((r) => r.place_id === place.id);
  const scores = reviews.flatMap(r => r.rating == null ? [] : [r.rating]);
  const mine = reviews.find((r) => r.author_id === uid);
  const cover = stage === 1 && photosForPlace(space, place.id)[0];
  const { url } = useSignedUrl(cover ? previewPath(cover) : null);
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
    const root = document.documentElement;
    // The album viewer may outlive this sheet if a partner archives the place.
    root.classList.add(styles.locked);
    const release = showSheet(el);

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
      release();
      root.classList.remove(styles.locked);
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
    const exit = el.animate([{ transform: "translateY(0)" }, { transform: "translateY(100%)" }], {
      duration: 145,
      easing: "ease-in",
      fill: "forwards",
    });
    exit.onfinish = () => {
      if (dialog.current === el && el.isConnected) onClose();
    };
  }

  // Only the header captures movement. The content scrolls independently.
  function start(e: PointerEvent<HTMLElement>) {
    if (!e.isPrimary || e.button !== 0 || (e.target as Element).closest("button")) return;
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

  const closeLayer = () => setLayer(null);
  const facts = [
    [tr("방문일"), place.visited_on ? pretty(place.visited_on, true, lang) : ""],
    [tr("주소"), place.address],
    [tr("대표 메뉴"), place.menu],
    [tr("가격대"), place.price],
    [tr("메모"), place.memo],
  ].filter(([, value]) => value.trim());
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
              <span className={styles.category}>{tr(place.category)}</span>
              {author && (
                <span className={styles.author}>
                  <Avatar member={author} />
                  {t(author.nickname + " 저장", "Автор · " + author.nickname)}
                </span>
              )}
              <button aria-haspopup="dialog" onClick={() => setLayer("more")}>
                {tr("편집")}
              </button>
              <button className="icon-btn" aria-label={tr("닫기")} onClick={dismiss}>
                <Icon name="close" />
              </button>
            </div>
            <div className={styles.title}>
              {url && <img src={url} alt="" />}
              <div>
                <h2>{place.name}</h2>
                {stage === 1 && place.address && <p className={styles.address}>{place.address}</p>}
              </div>
              {stage > 1 && (
                <button
                  aria-label={stage === 2 ? tr("전체 보기") : tr("작게 보기")}
                  onClick={() => resize(stage === 2 ? 3 : 2)}
                >
                  <Icon name="right" size={18} />
                </button>
              )}
            </div>
          </header>
          <div className="pin-actions">
            {onPlan && (
              <button className="secondary" onClick={onPlan}>
                {t("동선에 추가", "В маршрут")}
              </button>
            )}
            {!place.visited_on ? (
              <button className="primary" onClick={() => setLayer("review")}>{tr("다녀왔어요")}</button>
            ) : (
              <button className={styles.again} aria-pressed={place.revisit} disabled={flag.busy}
                onClick={() => void flag.run(async () => {
                  await updateVisit(place, place.visited_on, !place.revisit);
                  await refresh();
                })}>
                {place.revisit ? "★ " : "☆ "}{tr("또 가고 싶어요")}
              </button>
            )}
          </div>
          <Notice text={flag.error} />
          {stage === 1 && (
            <button className={styles.expand} aria-expanded={false} onClick={() => resize(2)}>
              {tr("상세 보기")} <Icon name="right" size={16} />
            </button>
          )}
        </div>
        {feedback && (
          <div className={styles.prompt} role="status">
            <span>
              <Icon name="check" size={17} /> {placeMessage(lang, feedback)}
            </span>
          </div>
        )}
        <div className={styles.content} ref={content} inert={stage === 1}>
          {stage > 1 && (
            <>
              {space.couple.links_revision != null && <PlaceGallery place={place} />}
              <PlaceConnections place={place} />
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
                <details className={styles.reviews}>
                  <summary>
                    {tr("우리의 후기")}
                    {!!reviews.length && " · " + reviews.length}
                    {!!scores.length && " · ★ " + (scores.reduce((a,b)=>a+b,0)/scores.length).toLocaleString(lang)}
                  </summary>
                  {!mine && (
                    <button className="link" onClick={() => setLayer("review")}>
                      {tr("후기 쓰기")}
                    </button>
                  )}
                  {space.members.map((member) => {
                    const review = reviews.find((r) => r.author_id === member.user_id);
                    if (!review) return null;
                    const me = uid === member.user_id;
                    return (
                      <article key={member.user_id} data-slot={member.slot}>
                        <div className={styles.byline}>
                          <Avatar member={member} />
                          <strong>{member.nickname}</strong>
                          {review.rating != null && (
                            <span>
                              <Star /> {t(review.rating + "점", review.rating + " из 5")}
                            </span>
                          )}
                          {me && review && (
                            <div>
                              <button className="link" onClick={() => setLayer("review")}>
                                {tr("후기 수정")}
                              </button>
                              <button
                                className="link danger"
                                onClick={() => setLayer({ remove: place, review })}
                              >
                                {tr("후기 삭제")}
                              </button>
                            </div>
                          )}
                        </div>
                        {review?.menu && (
                          <small>
                            {tr("추천 메뉴 ·")} {review.menu}
                          </small>
                        )}
                        {review?.body && <p className="preserve">{review.body}</p>}
                      </article>
                    );
                  })}
                </details>
              )}
              <footer className={styles.management}>
                <small>
                  {tr("저장일 ·")} {pretty(koreaDay(new Date(place.created_at)), true, lang)}
                </small>
                <button className="link" onClick={() => resize(1)}>
                  {tr("접기")}
                </button>
              </footer>
            </>
          )}
        </div>
      </dialog>
      {layer === "more" && (
        <MoreActions
          place={place}
          onEdit={onEdit}
          onMove={onMove}
          onPlan={onPlan}
          onClose={closeLayer}
          onDelete={() => setLayer({ remove: place })}
        />
      )}
      {layer === "review" && (
        <ReviewEditor
          place={place}
          review={mine}
          onClose={closeLayer}
          onSaved={() => {
            if (!place.visited_on && onVisited) {
              onVisited(place.id);
              return;
            }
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
