"use client";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  albumGroups,
  albums,
  canRemove,
  type Filter,
  type Order,
} from "../lib/album";
import { useLocale } from "./Language";
import { useRoom } from "./room";
import { DeleteMedia } from "./DeleteMedia";
import { MediaTile } from "./MediaTile";
import { useLegacyPreviews } from "./useLegacyPreviews";
import { useReadPause } from "./useSignedUrl";
import { Icon, Empty } from "./ui";
import styles from "./Album.module.css";

const pageSize = 36;
const russian: Record<Filter, string> = {
  전체: "Все",
  사진: "Фото",
  동영상: "Видео",
  인생네컷: "Фотобудка",
  데이트별: "Свидания",
  즐겨찾기: "Избранное",
};
export function Album({ planId }: { planId?: string | null }) {
  const { space, uid, open, go, browsing } = useRoom();
  const { t, date, translate } = useLocale();
  const paused = useReadPause();
  const scoped = planId !== undefined;
  const plan = space.plans.find((p) => p.id === planId);
  const [restore] = useState(() =>
    scoped ? undefined : browsing.current.album,
  );
  const [filter, setFilter] = useState<Filter>(restore?.filter ?? "전체");
  const [order, setOrder] = useState<Order>(restore?.order ?? "최신순");
  const coupleTimeline = !scoped && filter === "전체";
  const [limit, setLimit] = useState(restore?.limit ?? pageSize);
  const [selection, setSelection] = useState<Set<string> | null>(null);
  const [confirm, setConfirm] = useState(false);
  const { groups, records, scope } = useMemo(
    () =>
      albumGroups(
        space.media,
        filter,
        order,
        planId,
        space.linkedPlans,
        space.plans,
      ),
    [space.media, space.linkedPlans, space.plans, filter, order, planId],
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
  const loadedItems = accessible.filter((m) => visible.has(m.id));
  const selectedPage =
    loadedItems.length > 0 && loadedItems.every((m) => selection?.has(m.id));
  const heading = selection
    ? t(chosen.length + "개 선택", "Выбрано " + chosen.length)
    : t("커플 앨범", "Наш альбом");
  const root = useRef<HTMLDivElement>(null);
  const restored = useRef(!restore);
  useLayoutEffect(() => {
    if (scoped || !space.mediaLoaded) return;
    if (!restored.current && restore) {
      const index = records.findIndex((r) => r.id === restore.id);
      if (index >= limit) {
        setLimit(Math.ceil((index + 1) / pageSize) * pageSize);
        return;
      }
      const el = root.current?.querySelector<HTMLElement>(
        '[data-media="' + restore.id + '"]',
      );
      window.scrollTo({
        top: el
          ? window.scrollY + el.getBoundingClientRect().top - (restore.top ?? 0)
          : restore.y,
        behavior: "instant",
      });
      restored.current = true;
    }
    let tick = 0;
    const capture = () => {
      tick = 0;
      const tiles = root.current?.querySelectorAll<HTMLElement>("[data-media]");
      if (!tiles) return;
      const anchor = Array.from(tiles).find(
        (t) => t.getBoundingClientRect().top >= 60,
      );
      browsing.current.album = {
        filter,
        order,
        limit,
        id: anchor?.dataset.media,
        top: anchor?.getBoundingClientRect().top,
        y: window.scrollY,
      };
    };
    const scroll = () => {
      if (!tick) tick = requestAnimationFrame(capture);
    };
    capture();
    window.addEventListener("scroll", scroll, { passive: true });
    return () => {
      cancelAnimationFrame(tick);
      window.removeEventListener("scroll", scroll);
    };
  }, [
    browsing,
    filter,
    order,
    limit,
    scoped,
    space.mediaLoaded,
    restore,
    records,
  ]);
  function chooseFilter(next: Filter) {
    // An explicit tap on All always returns to date order. Opening a viewer
    // or saving from All must not overwrite a manually selected order.
    if (!scoped && (next === "전체" || next !== filter)) setOrder("최신순");
    setFilter(next);
    setLimit(pageSize);
  }
  const upload = () =>
    open({
      type: "upload",
      plan,
      onSaved: (savedPlanId) => {
        if (scoped && savedPlanId !== planId) {
          go("album", { albumPlanId: savedPlanId });
          return;
        }
        if (filter !== "전체") chooseFilter("전체");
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
              <Icon name="left" size={15} /> {t("전체 앨범", "Весь альбом")}
            </button>
            {plan && (
              <button
                className="link"
                onClick={() => open({ type: "detail", id: plan.id })}
              >
                {t("데이트 보기", "К свиданию")} <Icon name="right" size={15} />
              </button>
            )}
          </div>
        )}
        <div className={styles.main}>
          <div className={styles.title}>
            <h1 className={scoped ? styles.scopedTitle : undefined}>
              {scoped && !selection
                ? (plan?.title ??
                  (planId
                    ? t("삭제된 데이트", "Свидание удалено")
                    : t("데이트 미연결", "Без свидания")))
                : heading}
            </h1>
            <p>
              {selection
                ? t(
                    "내 추억 " + accessible.length + "개",
                    "Мои файлы · " + accessible.length,
                  )
                : readable
                  ? t(
                      `사진 ${scope.length - movies}장 · 동영상 ${movies}개`,
                      `Фото ${scope.length - movies} · Видео ${movies}`,
                    )
                  : t("불러오는 중…", "Загрузка…")}
            </p>
          </div>
          {selection ? (
            <>
              <button className="link" onClick={reset}>
                {t("취소", "Отмена")}
              </button>
              <button
                className={styles.remove}
                disabled={!chosen.length}
                onClick={() => setConfirm(true)}
              >
                <Icon name="trash" size={17} /> {t("삭제", "Удалить")}
              </button>
            </>
          ) : (
            <>
              {!!records.length && readable && (
                <button
                  className="link"
                  onClick={() => setSelection(new Set())}
                >
                  {t("선택", "Выбрать")}
                </button>
              )}
              <button
                className={"primary " + styles.add}
                onClick={upload}
                aria-label={t("사진·영상 추가", "Добавить фото и видео")}
              >
                <Icon name="plus" size={18} />
                <span>
                  <span className={styles.addLabel}>{t("사진·영상 ", "")}</span>
                  {t("추가", "Добавить")}
                </span>
              </button>
            </>
          )}
        </div>
        {selection && (
          <div className={styles.select}>
            <button
              className="link"
              disabled={!loadedItems.length && !chosen.length}
              onClick={() =>
                setSelection(
                  new Set(
                    selectedPage || all ? [] : loadedItems.map((m) => m.id),
                  ),
                )
              }
            >
              {selectedPage || all
                ? t("선택 해제", "Снять выбор")
                : t(
                    "불러온 내 파일 " + loadedItems.length + "개 선택",
                    "Выбрать мои загруженные файлы (" +
                      loadedItems.length +
                      ")",
                  )}
            </button>
            {selectedPage && !all && (
              <button
                className="secondary"
                onClick={() =>
                  setSelection(new Set(accessible.map((m) => m.id)))
                }
              >
                {t(
                  "이 조건의 내 파일 전체 선택 (" + accessible.length + "개)",
                  "Выбрать все мои файлы по фильтру (" +
                    accessible.length +
                    ")",
                )}
              </button>
            )}
            <span>
              {t(
                "직접 올린 항목만 삭제할 수 있어요",
                "Удалять можно только свои файлы",
              )}
            </span>
          </div>
        )}
      </div>
      {!selection && (
        <div
          role="group"
          aria-label={t("앨범 분류", "Фильтры альбома")}
          className={styles.filters}
          data-scoped={scoped}
        >
          {albums
            .filter((name) => !scoped || name !== "데이트별")
            .map((name) => (
              <button
                key={name}
                aria-pressed={name === filter}
                onClick={() => chooseFilter(name)}
              >
                {name === "즐겨찾기" && <Icon name="heart" size={15} />}
                {t(name, russian[name])}
              </button>
            ))}
        </div>
      )}
      {!selection && !!scope.length && readable && (
        <div className={styles.order}>
          <span>
            {t(filter, russian[filter])} <b>{records.length}</b>
          </span>
          <label>
            <Icon name="sort" size={16} />
            <select
              aria-label={t("앨범 정렬", "Сортировка")}
              value={order}
              onChange={(e) => {
                setOrder(e.target.value as Order);
                setLimit(pageSize);
              }}
            >
              <option value="최신순">
                {coupleTimeline
                  ? t("최근 데이트순", "Сначала новые свидания")
                  : t("최신순", "Сначала новые")}
              </option>
              <option value="오래된 순">
                {coupleTimeline
                  ? t("오래된 데이트순", "Сначала старые свидания")
                  : t("오래된 순", "Сначала старые")}
              </option>
              <option value="등록순">
                {t("최근 등록순", "По дате загрузки")}
              </option>
            </select>
          </label>
        </div>
      )}
      {paused && (
        <p className={styles.status} role="status">
          {translate(paused)}
        </p>
      )}
      {!selection &&
        !legacy.busy &&
        !legacy.failed &&
        legacy.remaining > 0 &&
        !paused && (
          <div className={styles.status}>
            <button className="link" onClick={legacy.generate}>
              {t("내 파일 미리보기 만들기", "Создать миниатюры")}
            </button>
            <small>
              {t("원본을 최대 4개 읽어요.", "Будет прочитано до 4 оригиналов.")}
            </small>
          </div>
        )}
      {legacy.busy && (
        <small className={styles.status} role="status">
          {t(
            "이전 추억의 미리보기를 만들고 있어요…",
            "Готовим миниатюры старых снимков…",
          )}
        </small>
      )}
      {!legacy.busy && legacy.failed > 0 && (
        <div className={styles.status}>
          {t(
            `미리보기 ${legacy.failed}개를 만들지 못했어요.`,
            `Без миниатюры · ${legacy.failed}`,
          )}
          <button className="link" onClick={legacy.retry}>
            {t("다시 시도", "Повторить")}
          </button>
        </div>
      )}
      {readable && !records.length && (
        <Empty
          icon={filter === "즐겨찾기" ? "heart" : "album"}
          title={
            scoped && !scope.length
              ? t("이 앨범에 남은 추억이 없어요", "В этом альбоме пока пусто")
              : !scope.length
                ? t("첫 추억을 남겨 볼까요?", "Добавим первое воспоминание?")
                : filter === "즐겨찾기"
                  ? t(
                      "마음에 드는 추억에 하트를 눌러 보세요",
                      "Нажми на сердечко у любимого фото или видео",
                    )
                  : filter === "인생네컷"
                    ? t(
                        "사진 정보에서 인생네컷을 선택해 보세요",
                        "Отметь «Фотобудка» в описании фото",
                      )
                    : t(filter + "이 아직 없어요", "Здесь пока пусто")
          }
          action={
            scoped && !scope.length ? (
              <button className="secondary" onClick={() => go("album")}>
                {t("전체 앨범 보기", "Весь альбом")}
              </button>
            ) : filter === "즐겨찾기" && !!scope.length ? (
              <button
                className="secondary"
                onClick={() => chooseFilter("전체")}
              >
                {t("전체 보기", "Показать всё")}
              </button>
            ) : (
              <button className="secondary" onClick={upload}>
                {t("사진·영상 추가", "Добавить фото и видео")}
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
                    ? (plan?.title ?? t("데이트 미연결", "Без свидания"))
                    : date(key, true)}
                </h2>
                <small>
                  {list.length}
                  {t("개", "")}
                </small>
                {plan && !selection && (
                  <button
                    className="link"
                    onClick={() => open({ type: "detail", id: plan.id })}
                  >
                    {t("데이트 보기", "К свиданию")}{" "}
                    <Icon name="right" size={14} />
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
                          ...(coupleTimeline
                            ? { timelineOrder: order }
                            : { ids: records.map((r) => r.id) }),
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
          {t(
            `더 보기 · ${records.length - limit}개 남음`,
            `Показать ещё · осталось ${records.length - limit}`,
          )}
        </button>
      )}
      {confirm && (
        <DeleteMedia
          items={chosen}
          outside={chosen.filter((m) => !visible.has(m.id)).length}
          onCancel={() => setConfirm(false)}
          onDone={reset}
        />
      )}
    </div>
  );
}
