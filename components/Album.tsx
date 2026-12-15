"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  albumGroups,
  albums,
  canRemove,
  type Filter,
  type Order,
} from "../lib/album";
import { pretty } from "../lib/calendar";
import { useRoom } from "./room";
import { DeleteMedia } from "./DeleteMedia";
import { MediaTile } from "./MediaTile";
import { useLegacyPreviews } from "./useLegacyPreviews";
import { Icon, Empty } from "./ui";
import styles from "./Album.module.css";

const pageSize = 36;
export function Album({ planId }: { planId?: string | null }) {
  const { space, uid, open, go } = useRoom();
  const scoped = planId !== undefined;
  const plan = space.plans.find((p) => p.id === planId);
  const [filter, setFilter] = useState<Filter>("전체");
  const [order, setOrder] = useState<Order>("최신순");
  const [limit, setLimit] = useState(pageSize);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const { groups, records, scope } = useMemo(
    () => albumGroups(space.media, filter, order, planId, space.linkedPlans),
    [space.media, space.linkedPlans, filter, order, planId],
  );
  const shown = useMemo(() => records.slice(0, limit), [records, limit]);
  const legacy = useLegacyPreviews(shown);
  const movies = scope.filter((m) => m.mime.startsWith("video/")).length;
  const accessible = records.filter((m) =>
    canRemove(m, uid, space.couple.cover_path),
  );
  const chosen = selection ? accessible.filter((m) => selection.has(m.id)) : [];
  const all = !!accessible.length && chosen.length === accessible.length;
  const visible = new Set(shown.map((m) => m.id));
  const heading = selection ? chosen.length + "개 선택" : "커플 앨범";
  const root = useRef<HTMLDivElement>(null);
  const upload = () =>
    open({
      type: "upload",
      plan,
      onSaved: (savedPlanId) => {
        if (scoped && savedPlanId !== planId) {
          go("album", { albumPlanId: savedPlanId });
          return;
        }
        // Show the batch even if it belongs to an older day or another filter.
        setFilter("전체");
        setOrder("등록순");
        setLimit(pageSize);
        window.scrollTo(0, 0);
      },
    });
  const positions = useRef(new Map<string, { x: number; y: number }>());
  const previousCount = useRef(records.length);
  useLayoutEffect(() => {
    if (
      !root.current ||
      window.matchMedia("(prefers-reduced-motion: reduce)").matches
    )
      return;
    // Read geometry first, then animate only tiles near the viewport.
    const before = positions.current;
    const next = new Map<string, { x: number; y: number }>();
    const moved: { el: HTMLElement; x: number; y: number }[] = [];
    const deleting = records.length < previousCount.current;
    for (const el of root.current.querySelectorAll<HTMLElement>(
      "[data-media]",
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.bottom < -120 || rect.top > window.innerHeight + 120) continue;
      const id = el.dataset.media!;
      const x = rect.left,
        y = rect.top + window.scrollY;
      next.set(id, { x, y });
      const old = before.get(id);
      if (
        deleting &&
        old &&
        Math.abs(old.y - y) < rect.height * 2 &&
        (old.x !== x || old.y !== y)
      )
        moved.push({ el, x: old.x - x, y: old.y - y });
    }
    positions.current = next;
    previousCount.current = records.length;
    for (const { el, x, y } of moved)
      el.animate?.(
        [
          { transform: "translate(" + x + "px," + y + "px)" },
          { transform: "translate(0,0)" },
        ],
        { duration: 200, easing: "ease-out" },
      );
  }, [shown, records.length, !!selection]);
  const reset = () => {
    setSelection(null);
    setConfirm(false);
  };
  const readable = space.mediaLoaded;
  function toggle(id: string) {
    setSelection((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }
  return (
    <div className={styles.album} ref={root}>
      <div className={styles.sticky}>
        {scoped && !selection && (
          <div className={styles.scope}>
            <button className="link" onClick={() => go("album")}>
              <Icon name="left" size={15} /> 전체 앨범
            </button>
            {plan && (
              <button
                className="link"
                onClick={() => open({ type: "detail", id: plan.id })}
              >
                데이트 보기 <Icon name="right" size={15} />
              </button>
            )}
          </div>
        )}
        <div className={styles.main}>
          <div className={styles.title}>
            <h1 className={scoped ? styles.scopedTitle : undefined}>
              {scoped && !selection
                ? (plan?.title ?? (planId ? "삭제된 데이트" : "데이트 미연결"))
                : heading}
            </h1>
            <p>
              {selection
                ? "내 추억 " + accessible.length + "개"
                : readable
                  ? "사진 " +
                    (scope.length - movies) +
                    "장 · 동영상 " +
                    movies +
                    "개"
                  : "불러오는 중…"}
            </p>
          </div>
          {selection ? (
            <>
              <button className="link" onClick={reset}>
                취소
              </button>
              <button
                className={styles.remove}
                disabled={!chosen.length}
                onClick={() => setConfirm(true)}
              >
                <Icon name="trash" size={17} /> 삭제
              </button>
            </>
          ) : (
            <>
              {!!records.length && readable && (
                <button
                  className="link"
                  onClick={() => setSelection(new Set())}
                >
                  선택
                </button>
              )}
              <button
                className={"primary " + styles.add}
                onClick={upload}
                aria-label="사진·영상 추가"
              >
                <Icon name="plus" size={18} />
                <span>
                  <span className={styles.addLabel}>사진·영상 </span>추가
                </span>
              </button>
            </>
          )}
        </div>
        {selection && (
          <div className={styles.select}>
            <button
              className="link"
              disabled={!accessible.length}
              onClick={() =>
                setSelection(new Set(all ? [] : accessible.map((m) => m.id)))
              }
            >
              <Icon name="check" size={15} /> {all ? "선택 해제" : "전체 선택"}
            </button>
            <span>직접 올린 항목만 삭제할 수 있어요</span>
          </div>
        )}
      </div>
      {!selection && (
        <div
          role="group"
          aria-label="앨범 분류"
          className={styles.filters}
          data-scoped={scoped}
        >
          {albums
            .filter((name) => !scoped || name !== "데이트별")
            .map((name) => (
              <button
                key={name}
                aria-pressed={name === filter}
                onClick={() => {
                  setFilter(name);
                  setLimit(pageSize);
                }}
              >
                {name === "즐겨찾기" && <Icon name="heart" size={15} />}
                {name}
              </button>
            ))}
        </div>
      )}
      {!selection && !!scope.length && readable && (
        <div className={styles.order}>
          <span>
            {filter} <b>{records.length}</b>
          </span>
          <label>
            <Icon name="sort" size={16} />
            <select
              aria-label="앨범 정렬"
              value={order}
              onChange={(e) => {
                setOrder(e.target.value as Order);
                setLimit(pageSize);
              }}
            >
              <option>최신순</option>
              <option>오래된 순</option>
              <option value="등록순">최근 등록순</option>
            </select>
          </label>
        </div>
      )}
      {legacy.busy && (
        <small className={styles.status} role="status">
          이전 추억의 미리보기를 만들고 있어요…
        </small>
      )}
      {!legacy.busy && legacy.failed > 0 && (
        <div className={styles.status}>
          미리보기 {legacy.failed}개를 만들지 못했어요.
          <button className="link" onClick={legacy.retry}>
            다시 시도
          </button>
        </div>
      )}
      {readable && !records.length && (
        <Empty
          icon={filter === "즐겨찾기" ? "heart" : "album"}
          title={
            scoped && !scope.length
              ? "이 앨범에 남은 추억이 없어요"
              : !scope.length
                ? "첫 추억을 남겨 볼까요?"
                : filter === "즐겨찾기"
                  ? "마음에 드는 추억에 하트를 눌러 보세요"
                  : filter === "인생네컷"
                    ? "사진 정보에서 인생네컷을 선택해 보세요"
                    : filter + "이 아직 없어요"
          }
          action={
            scoped && !scope.length ? (
              <button className="secondary" onClick={() => go("album")}>
                전체 앨범 보기
              </button>
            ) : filter === "즐겨찾기" && !!scope.length ? (
              <button className="secondary" onClick={() => setFilter("전체")}>
                전체 보기
              </button>
            ) : (
              <button className="secondary" onClick={upload}>
                사진·영상 추가
              </button>
            )
          }
        />
      )}
      {readable &&
        Array.from(groups).map(([key, list]) => {
          if (!list.some((item) => visible.has(item.id))) return null;
          const plan =
            filter === "데이트별"
              ? space.plans.find((p) => p.id === key)
              : null;
          return (
            <section key={key} className={styles.group}>
              <div className={styles.groupHead}>
                <h2>
                  {filter === "데이트별"
                    ? (plan?.title ?? "데이트 미연결")
                    : pretty(key, true)}
                </h2>
                <small>{list.length}개</small>
                {plan && !selection && (
                  <button
                    className="link"
                    onClick={() => open({ type: "detail", id: plan.id })}
                  >
                    데이트 보기 <Icon name="right" size={14} />
                  </button>
                )}
              </div>
              <div className={styles.grid}>
                {list
                  .filter((m) => visible.has(m.id))
                  .map((m) => (
                    <MediaTile
                      key={m.id}
                      item={m}
                      open={() =>
                        open({
                          type: "media",
                          media: m,
                          ids: records.map((r) => r.id),
                        })
                      }
                      selecting={!!selection}
                      selected={selection?.has(m.id)}
                      locked={!canRemove(m, uid, space.couple.cover_path)}
                      select={() => toggle(m.id)}
                      hold={() => setSelection(new Set([m.id]))}
                    />
                  ))}
              </div>
            </section>
          );
        })}
      {records.length > limit && (
        <button
          className="secondary wide"
          onClick={() => setLimit((v) => v + pageSize)}
        >
          더 보기 · {records.length - limit}개 남음
        </button>
      )}
      {confirm && (
        <DeleteMedia
          items={chosen}
          onCancel={() => setConfirm(false)}
          onDone={reset}
        />
      )}
    </div>
  );
}
