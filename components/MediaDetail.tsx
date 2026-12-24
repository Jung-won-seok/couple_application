"use client";

import { showSheet } from "./dialogStack";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent,
} from "react";
import { albumGroups, canRemove, recordDay, type Order } from "../lib/album";
import { useLocale } from "./Language";
import { MediaExport } from "./MediaExport";
import { check, db } from "../lib/db";
import { toggleFavorite } from "../lib/mediaActions";
import {
  measure,
  origin,
  swipeAction,
  zoomPhoto,
  type Point,
} from "../lib/mediaGesture";
import type { Media } from "../lib/model";
import { isDrive, mediaError } from "../lib/mediaTransfer";
import { driveCommand } from "../lib/driveClient";
import { DeleteMedia } from "./DeleteMedia";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import {
  playbackPosition,
  useSignedUrl,
  type PlaybackInfo,
} from "./useSignedUrl";
import styles from "./MediaDetail.module.css";

const glyph = {
  more: "M5 12h.1M12 12h.1M19 12h.1",
  save: "M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4",
  delete: "M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7",
  edit: "M14 5l5 5M4 20l4.5-1L21 6.5 17.5 3 5 15.5z",
  zoom: "M16.5 16.5 21 21M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0M7 10.5h7m-3.5-3.5v7",
  fit: "M9 4v5H4m11-5v5h5M9 20v-5H4m11 5v-5h5",
};
function Glyph({ name }: { name: keyof typeof glyph }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={name === "more" ? 3.4 : 1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={glyph[name]} />
    </svg>
  );
}

type Navigate = (delta: number) => void;
type StageEvent = PointerEvent<HTMLDivElement>;

function useGestures(video: boolean, step: Navigate, close: () => void) {
  const stage = useRef<HTMLDivElement>(null);
  const surface = useRef<HTMLDivElement>(null);
  const pose = useRef(origin);
  const points = useRef(new Map<number, Point>());
  const gesture = useRef({
    start: measure(origin),
    initial: origin,
    single: false,
  });
  const tap = useRef<{ time: number; at: Point } | null>(null);
  const [zoomed, setZoomed] = useState(false);

  function paint(next: typeof origin, animate = false) {
    const element = surface.current;
    if (!element) return;
    element.style.transitionDuration = animate ? "180ms" : "0ms";
    element.style.transform =
      "translate3d(" +
      next.x +
      "px," +
      next.y +
      "px,0) scale(" +
      next.scale +
      ")";
    if (next.scale > 1 !== pose.current.scale > 1) setZoomed(next.scale > 1);
    pose.current = next;
  }

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const reset = new ResizeObserver(() => {
      points.current.clear();
      paint(origin);
    });
    reset.observe(element);
    return () => reset.disconnect();
  }, []);

  function bounds() {
    const el = stage.current!;
    const img = el.querySelector("img");
    return {
      width: el.clientWidth,
      height: el.clientHeight,
      aspect:
        img?.naturalWidth && img.naturalHeight
          ? img.naturalWidth / img.naturalHeight
          : el.clientWidth / (el.clientHeight || 1) || 1,
    };
  }
  function toggleZoom(at: Point = origin) {
    paint(
      pose.current.scale > 1
        ? origin
        : zoomPhoto(origin, at, at, 2.5, bounds()),
      true,
    );
  }
  function relative(e: StageEvent) {
    const area = e.currentTarget.getBoundingClientRect();
    return {
      x: e.clientX - area.left - area.width / 2,
      y: e.clientY - area.top - area.height / 2,
    };
  }
  function center() {
    const [a, b] = points.current.values();
    return measure(a, b);
  }
  function start(e: StageEvent) {
    if (
      e.button !== 0 ||
      points.current.size >= 2 ||
      (e.target as Element).closest("button, a")
    )
      return;
    // Leave the player controls, including its seek bar, to the browser.
    if (
      video &&
      (e.pointerType === "mouse" ||
        points.current.size ||
        e.clientY > e.currentTarget.getBoundingClientRect().bottom - 70)
    )
      return;
    if (!video) e.currentTarget.setPointerCapture(e.pointerId);
    points.current.set(e.pointerId, relative(e));
    const single = points.current.size === 1;
    if (!single) tap.current = null;
    if (!single && pose.current.scale === 1) paint(origin);
    gesture.current = { start: center(), initial: pose.current, single };
  }
  function move(e: StageEvent) {
    if (!points.current.has(e.pointerId)) return;
    points.current.set(e.pointerId, relative(e));
    const { start, initial, single } = gesture.current;
    const now = center();
    if (!single || initial.scale > 1) {
      const ratio = start.distance ? now.distance / start.distance : 1;
      paint(zoomPhoto(initial, start, now, initial.scale * ratio, bounds()));
    } else if (!video) {
      const dx = now.x - start.x,
        dy = now.y - start.y;
      if (Math.abs(dx) > Math.abs(dy)) paint({ scale: 1, x: dx * 0.6, y: 0 });
      else paint({ scale: 1, x: 0, y: Math.max(0, dy) * 0.75 });
    }
  }
  function finish(e: StageEvent) {
    if (!points.current.delete(e.pointerId)) return;
    if (points.current.size) {
      gesture.current = {
        start: center(),
        initial: pose.current,
        single: false,
      };
      return;
    }
    const { start, initial, single } = gesture.current;
    if (pose.current.scale <= 1.02) paint(origin, true);
    if (!single || e.type !== "pointerup") return;
    const end = relative(e);
    const dx = end.x - start.x,
      dy = end.y - start.y;
    if (!video && Math.hypot(dx, dy) < 10) {
      const last = tap.current;
      if (
        last &&
        e.timeStamp - last.time < 310 &&
        Math.hypot(last.at.x - end.x, last.at.y - end.y) < 32
      ) {
        tap.current = null;
        toggleZoom(end);
      } else tap.current = { at: end, time: e.timeStamp };
      return;
    }
    tap.current = null;
    if (initial.scale > 1) return;
    const action = swipeAction(dx, dy);
    if (action === "close") close();
    if (action === "previous") step(-1);
    if (action === "next") step(1);
  }

  return {
    zoomed,
    toggleZoom,
    surface,
    events: {
      ref: stage,
      onPointerDown: start,
      onPointerMove: move,
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: finish,
    },
  };
}

function Movie({
  url,
  item,
  onError,
  paused,
  source,
}: {
  url: string;
  item: Media;
  onError: () => void;
  paused: boolean;
  source?: "playback" | "original";
}) {
  const ref = useRef<HTMLVideoElement>(null);
  const { t } = useLocale();
  const [tapRequired, setTapRequired] = useState(false);
  const resume = useRef(!!source);
  const covered = useRef(paused);
  const counted = useRef(false);
  const { uid } = useRoom();
  const poster = useSignedUrl(item.thumbnail_path);
  useEffect(() => {
    const player = ref.current!;
    const remember = () => {
      if (player.ended) playbackPosition(item.path, 0);
      else if (player.currentTime > 0 && player.readyState >= 1)
        playbackPosition(item.path, player.currentTime);
    };
    const restore = () => {
      const position = playbackPosition(item.path);
      if (position > 0 && position < player.duration)
        player.currentTime = position;
      if (resume.current && !document.hidden && !covered.current)
        void player.play().catch(() => {
          if (ref.current === player && player.getAttribute("src") === url)
            setTapRequired(true);
        });
      resume.current = false;
    };
    const pause = () => player.pause();
    const whenHidden = () => {
      if (document.hidden) pause();
    };
    player.addEventListener("loadedmetadata", restore);
    player.addEventListener("timeupdate", remember);
    player.addEventListener("ended", remember);
    player.src = url;
    window.addEventListener("pagehide", pause);
    document.addEventListener("visibilitychange", whenHidden);
    return () => {
      window.removeEventListener("pagehide", pause);
      document.removeEventListener("visibilitychange", whenHidden);
      player.removeEventListener("loadedmetadata", restore);
      player.removeEventListener("timeupdate", remember);
      player.removeEventListener("ended", remember);
      resume.current = !player.paused && !player.ended;
      remember();
      pause();
      player.removeAttribute("src");
      player.load();
    };
  }, [url, item.path]);
  useEffect(() => {
    covered.current = paused;
    if (paused) ref.current?.pause();
  }, [paused]);
  return (
    <>
      <video
        ref={ref}
        controls
        playsInline
        preload="metadata"
        poster={poster.url ?? undefined}
        aria-label={item.caption || t("동영상", "Видео")}
        onError={onError}
        onPlaying={() => {
          setTapRequired(false);
          if (source !== "playback" || counted.current) return;
          counted.current = true;
          void driveCommand(uid)({ action: "played", id: item.id }).catch(
            () => {},
          );
        }}
        onEnded={() => {
          counted.current = false;
        }}
      />
      {tapRequired && !paused && (
        <button
          type="button"
          className={styles.startPlayback}
          onClick={() =>
            void ref.current?.play().catch(() => setTapRequired(true))
          }
        >
          {t("재생", "Воспроизвести")}
        </button>
      )}
    </>
  );
}

function DriveMovie({ item, paused }: { item: Media; paused: boolean }) {
  const { uid } = useRoom();
  const { t, translate } = useLocale();
  const [info, setInfo] = useState<PlaybackInfo>();
  const [attempt, setAttempt] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [message, setMessage] = useState("");
  const [original, setOriginal] = useState(false);
  const [broken, setBroken] = useState(false);
  const play = !!attempt && info?.status === "ready" && !message;
  const kind = original ? "original" : "playback";
  const signed = useSignedUrl(play || original ? item.path : null, false, kind);
  const poster = useSignedUrl(!signed.url ? item.thumbnail_path : null);

  useEffect(() => {
    if (original) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    let checks = 0;
    let pendingCheck = false;
    let inFlight = false;
    const resume = () => {
      if (
        !pendingCheck ||
        inFlight ||
        document.hidden ||
        !navigator.onLine ||
        signal.aborted
      )
        return;
      pendingCheck = false;
      window.clearTimeout(timer);
      setWaiting(true);
      void checkStatus();
    };
    setMessage("");
    setWaiting(true);
    async function checkStatus() {
      if (signal.aborted || inFlight) return;
      inFlight = true;
      pendingCheck = false;
      try {
        const command = driveCommand(uid);
        const lookup = () =>
          command<PlaybackInfo>({ action: "lookup", id: item.id }, signal);
        let state = await lookup();
        // Opening a detail or swiping past it must never regenerate a cache.
        // An explicit tap starts at most one enqueue, then only DB lookups.
        if (state.playback) state = { ...state, status: "ready" };
        if (
          attempt &&
          checks === 0 &&
          state.connected &&
          !["ready", "preparing"].includes(state.status)
        ) {
          state = await command<PlaybackInfo>(
            { action: "enqueue", id: item.id },
            signal,
          );
        }
        if (signal.aborted) return;
        setMessage("");
        setInfo(state);
        if (attempt && state.status === "preparing" && ++checks < 30) {
          pendingCheck = true;
          timer = window.setTimeout(
            () => {
              if (!document.hidden && navigator.onLine) resume();
              else setWaiting(false);
            },
            Math.min(8000, 1500 + 500 * checks),
          );
        } else setWaiting(false);
      } catch (error) {
        if (signal.aborted) return;
        pendingCheck = checks > 0 && !navigator.onLine;
        setWaiting(false);
        setMessage(
          error instanceof Error ? error.message : "파일을 불러오지 못했어요.",
        );
      } finally {
        inFlight = false;
      }
    }
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    void checkStatus();
    return () => {
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [attempt, item.id, uid, original]);

  if (signed.url && !broken)
    return (
      <div className={styles.surface}>
        <Movie
          item={item}
          url={signed.url}
          source={kind}
          paused={paused}
          onError={() => setBroken(true)}
        />
      </div>
    );
  const status = info?.status;
  const text = {
    stored: t("원본 보관 완료", "Оригинал сохранён"),
    preparing: t("영상 준비 중", "Готовим видео"),
    ready: t("재생 가능 · 최대 720p", "Готово к просмотру · до 720p"),
    evicted: t(
      "재생본 정리됨 · 원본은 보관 중이에요.",
      "Копия для просмотра удалена. Оригинал сохранён.",
    ),
    blocked: t(
      "사용량 제한 · 한도가 회복되면 다시 시도해 주세요.",
      "Достигнут лимит. Повтори после восстановления лимита.",
    ),
    reconnect: t(
      "원본 재연결 필요 · 원석이 설정에서 Drive 연결과 원본을 확인해 주세요.",
      "Нужно восстановить доступ к оригиналу. Вонсок может проверить Диск и файл в настройках.",
    ),
    failed: t(
      "재생본을 만들지 못했어요. 원본 내보내기를 이용할 수 있어요.",
      "Не удалось подготовить видео. Можно скачать оригинал.",
    ),
  };
  const issue = message || signed.error;
  const busy =
    (waiting && !original) ||
    !!((play || original) && !signed.failed && !broken);
  function request(useOriginal: boolean) {
    setBroken(false);
    setMessage("");
    if (useOriginal === original && (signed.failed || broken)) signed.retry();
    setOriginal(useOriginal);
    if (!useOriginal) setAttempt((v) => v + 1);
  }
  return (
    <>
      {poster.url && (
        <div className={styles.surface} aria-hidden="true">
          <img
            src={poster.url}
            alt=""
            className={styles.poster}
            draggable={false}
          />
        </div>
      )}
      <div className={styles.problem + " " + styles.playback}>
        <strong role="status">
          {issue
            ? translate(issue)
            : broken
              ? t(
                  "재생이 중단됐어요. 다시 시도하거나 원본을 내보내 주세요.",
                  "Воспроизведение прервано. Повтори или скачай оригинал.",
                )
              : !status
                ? t("확인 중…", "Проверяем…")
                : info?.connected === false
                  ? status === "ready"
                    ? t(
                        "재생 가능 · 원본은 재연결이 필요해요.",
                        "Можно смотреть копию. Для оригинала нужно подключить Диск.",
                      )
                    : text.reconnect
                  : text[status]}
        </strong>
        {busy ? (
          <span>{t("잠시 기다려 주세요…", "Подожди немного…")}</span>
        ) : (
          <button type="button" onClick={() => request(false)}>
            <Icon name="play" size={16} />
            {issue ||
            broken ||
            status === "blocked" ||
            status === "reconnect" ||
            (!info?.connected && status !== "ready")
              ? t("다시 확인", "Проверить снова")
              : status === "preparing"
                ? t("영상 준비 상태 확인", "Проверить готовность видео")
                : status === "evicted" || status === "failed"
                  ? t("다시 만들어 재생", "Подготовить заново")
                  : t("동영상 재생", "Воспроизвести")}
          </button>
        )}
        {info?.connected &&
          !original &&
          (!busy || status === "preparing") &&
          (status !== "ready" || issue || broken) && (
            <button type="button" onClick={() => request(true)}>
              {t(
                "원본으로 재생 · 데이터 사용량 큼",
                "Смотреть оригинал · большой расход трафика",
              )}
            </button>
          )}
      </div>
    </>
  );
}

function MediaEditor({
  item,
  close,
  remove,
}: {
  item: Media;
  close: () => void;
  remove?: () => void;
}) {
  const { space, uid, refresh } = useRoom();
  const { t, locale, date } = useLocale();
  const action = useAction();
  const plans = space.plans
    .filter((p) => p.kind === "date" && (p.start_day || p.id === item.plan_id))
    .sort((a, b) => (b.start_day ?? "").localeCompare(a.start_day ?? ""));
  const uploaded = new Intl.DateTimeFormat(locale, {
    timeZone: "Asia/Seoul",
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(item.created_at));
  const [initial] = useState(item);
  const [dirty, setDirty] = useState(false);
  const changed =
    initial.caption !== item.caption ||
    initial.day !== item.day ||
    initial.plan_id !== item.plan_id ||
    initial.fourcut !== item.fourcut;
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (changed) return;
    const fields = new FormData(event.currentTarget);
    const link = String(fields.get("plan") || "");
    const caption = String(fields.get("caption") || "").trim();
    void action.run(async () => {
      check(
        await db()
          .from("media")
          .update({
            day: fields.get("day"),
            caption,
            plan_id: link || null,
            fourcut: fields.has("strip"),
          })
          .eq("id", item.id)
          .select("id")
          .single(),
      );
      await refresh();
      close();
    });
  }

  return (
    <Dialog
      title={t("추억 정보 수정", "Изменить сведения")}
      onClose={() => {
        if (!action.busy) close();
      }}
      confirmDiscard
    >
      <form className="stack" onSubmit={save} onChange={() => setDirty(true)}>
        <small>
          {t("등록일", "Загружено")} · {uploaded}
        </small>
        <Field label={t("앨범 날짜", "Дата в альбоме")}>
          <input type="date" name="day" defaultValue={initial.day} required />
        </Field>
        <Field label={t("설명", "Описание")}>
          <textarea
            name="caption"
            rows={2}
            maxLength={160}
            defaultValue={initial.caption}
            placeholder={t("이 순간을 한마디로", "Пара слов об этом моменте")}
          />
        </Field>
        <Field label={t("연결할 데이트", "Свидание")}>
          <select name="plan" defaultValue={initial.plan_id || ""}>
            <option value="">{t("연결하지 않음", "Не привязывать")}</option>
            {plans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
                {p.start_day && " · " + date(p.start_day, true)}
              </option>
            ))}
          </select>
        </Field>
        <label className="check">
          <input
            type="checkbox"
            name="strip"
            defaultChecked={initial.fourcut}
          />
          {t("인생네컷 모음에도 담기", "Добавить в «Фотобудку»")}
        </label>
        <Notice
          text={
            changed
              ? t(
                  "다른 기기에서 수정했어요. 닫았다가 다시 열어 최신 정보를 확인해 주세요.",
                  "На другом устройстве появились изменения. Закрой и открой снова, чтобы увидеть новую версию.",
                )
              : action.error
          }
        />
        <button className="primary" disabled={changed || action.busy}>
          {action.busy
            ? t("저장 중…", "Сохраняем…")
            : t("변경사항 저장", "Сохранить изменения")}
        </button>
        {remove ? (
          !dirty && (
            <button
              type="button"
              className={styles.remove}
              onClick={remove}
              disabled={action.busy}
            >
              <Glyph name="delete" /> {t("이 추억 삭제", "Удалить файл")}
            </button>
          )
        ) : (
          <small>
            {item.author_id === uid
              ? t(
                  "프로필에 사용 중인 사진은 먼저 다른 사진으로 바꿔 주세요.",
                  "Сначала выбери другое фото для профиля.",
                )
              : t(
                  "올린 사람만 삭제할 수 있어요.",
                  "Удалить файл может только автор.",
                )}
          </small>
        )}
      </form>
    </Dialog>
  );
}

function Frame({
  item,
  position,
  count,
  step,
  close,
  remove,
  deleting,
}: {
  item: Media;
  position: number;
  count: number;
  step: Navigate;
  close: () => void;
  remove: () => void;
  deleting: boolean;
}) {
  const { space, uid, open, refresh } = useRoom();
  const { t, date, translate } = useLocale();
  const action = useAction();
  const [expanded, setExpanded] = useState(false);
  const [clipped, setClipped] = useState(false);
  const caption = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const el = caption.current;
    if (!el || expanded) return;
    const measure = () => setClipped(el.scrollHeight > el.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [item.caption, expanded]);
  const [exporting, setExporting] = useState(false);
  const [editing, setEditing] = useState(false);
  const [broken, setBroken] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [requestedPoster, requestPoster] = useState(false);
  const video = item.mime.startsWith("video/");
  const hybridVideo = video && isDrive(item.path);
  const { url, failed, retry, error } = useSignedUrl(
    hybridVideo ? null : item.path,
  );
  const removable = canRemove(item, uid, space.couple.cover_path);
  const author = space.members.find((m) => m.user_id === item.author_id);
  const plan = space.plans.find((p) => p.id === item.plan_id);
  const { zoomed, toggleZoom, surface, events } = useGestures(
    video,
    step,
    close,
  );
  const title =
    item.caption || (video ? t("동영상", "Видео") : t("사진", "Фото"));

  return (
    <>
      <header className={styles.top}>
        <button type="button" aria-label={t("닫기", "Закрыть")} onClick={close}>
          <Icon name="close" size={22} />
        </button>
        <div aria-live="polite" aria-atomic="true">
          <strong>{date(recordDay(item), true)}</strong>
          <span>
            {author?.nickname} ·{" "}
            {item.fourcut
              ? t("인생네컷", "Фотобудка")
              : video
                ? t("동영상", "Видео")
                : t("사진", "Фото")}
          </span>
        </div>
        <span aria-hidden="true" />
      </header>
      <div className={styles.stage} {...events}>
        {hybridVideo ? (
          <DriveMovie item={item} paused={editing || deleting || exporting} />
        ) : failed || broken ? (
          <div className={styles.problem} role="alert">
            <Icon name="album" size={30} />
            <strong>
              {video
                ? t(
                    "동영상을 재생할 수 없어요.",
                    "Не удалось воспроизвести видео.",
                  )
                : t("사진을 표시할 수 없어요.", "Не удалось показать фото.")}
            </strong>
            <span>
              {error
                ? translate(error)
                : broken
                  ? t(
                      "이 기기에서 지원하지 않는 형식일 수 있어요. 원본을 저장해 열어 보세요.",
                      "Возможно, устройство не поддерживает этот формат. Скачай и открой оригинал.",
                    )
                  : t(
                      "네트워크 연결을 확인해 주세요.",
                      "Проверь подключение к интернету.",
                    )}
            </span>
            <button
              type="button"
              onClick={() => {
                setLoaded(false);
                setBroken(false);
                retry();
              }}
            >
              {t("다시 시도", "Повторить")}
            </button>
          </div>
        ) : (
          <>
            {(!url || (!video && !loaded)) && (
              <span role="status" className={styles.loading}>
                {t("불러오는 중…", "Загрузка…")}
              </span>
            )}
            <div className={styles.surface} ref={surface}>
              {url &&
                (video ? (
                  <Movie
                    url={url}
                    item={item}
                    onError={() => setBroken(true)}
                    paused={editing || deleting || exporting}
                  />
                ) : (
                  <img
                    alt={title}
                    src={url}
                    onLoad={() => setLoaded(true)}
                    onError={() => setBroken(true)}
                    draggable={false}
                  />
                ))}
            </div>
            {!video && loaded && (
              <button
                type="button"
                className={styles.zoom}
                onClick={() => toggleZoom()}
                aria-label={
                  zoomed
                    ? t("원래 크기로", "Исходный размер")
                    : t("사진 확대", "Увеличить фото")
                }
              >
                <Glyph name={zoomed ? "fit" : "zoom"} />
              </button>
            )}
          </>
        )}
      </div>
      <footer className={styles.bottom}>
        {isDrive(item.path) && !video && !item.thumbnail_path && (
          <div className={styles.description} role="status">
            <button
              type="button"
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  requestPoster(false);
                  const result = await driveCommand(uid)<PlaybackInfo>({
                    action: "enqueue",
                    id: item.id,
                  });
                  if (!result.connected)
                    throw mediaError(503, { error: "reconnect" });
                  if (result.status === "reconnect")
                    throw mediaError(409, { error: "original" });
                  requestPoster(true);
                  await refresh();
                })
              }
            >
              <Icon name="album" size={16} />
              {requestedPoster
                ? t(
                    "미리보기를 요청했어요 · 다시 확인",
                    "Миниатюра запрошена · проверить",
                  )
                : t("목록 미리보기 다시 만들기", "Создать миниатюру заново")}
            </button>
          </div>
        )}
        {action.error && (
          <p role="alert" className={styles.error}>
            {translate(action.error)}
          </p>
        )}
        {(item.caption || plan) && (
          <div className={styles.description}>
            {item.caption && (
              <>
                <p ref={caption} data-expanded={expanded}>
                  {item.caption}
                </p>
                {(expanded || clipped) && (
                  <button
                    aria-expanded={expanded}
                    onClick={() => setExpanded((v) => !v)}
                  >
                    {expanded
                      ? t("접기", "Свернуть")
                      : t("더 읽기", "Читать дальше")}
                  </button>
                )}
              </>
            )}
            {plan && (
              <button
                type="button"
                onClick={() => open({ type: "detail", id: plan.id })}
              >
                <Icon name="date" size={15} />
                <span>{plan.title}</span>
                <Icon name="right" size={15} />
              </button>
            )}
          </div>
        )}
        {count > 1 && (
          <div className={styles.pager}>
            <button
              aria-label={t("이전 추억", "Предыдущий файл")}
              disabled={position <= 0}
              onClick={() => step(-1)}
            >
              <Icon name="left" />
            </button>
            <span role="status">
              {position + 1} / {count}
            </span>
            <button
              aria-label={t("다음 추억", "Следующий файл")}
              disabled={position >= count - 1}
              onClick={() => step(1)}
            >
              <Icon name="right" />
            </button>
          </div>
        )}
        <div className={styles.actions}>
          <button
            type="button"
            aria-haspopup="dialog"
            aria-label={t("원본 내보내기", "Экспорт оригинала")}
            onClick={() => setExporting(true)}
          >
            <Glyph name="save" />
            {t("원본 내보내기", "Экспорт")}
          </button>
          <button
            type="button"
            aria-pressed={item.favorite}
            disabled={action.busy}
            onClick={() => {
              void action.run(async () => {
                await toggleFavorite(item);
                await refresh();
              });
            }}
          >
            <Icon name="heart" size={22} />
            {t("즐겨찾기", "Избранное")}
          </button>
          <button
            type="button"
            onClick={() => setEditing(true)}
            aria-haspopup="dialog"
          >
            <Glyph name="edit" />
            {t("정보 수정", "Изменить")}
          </button>
          <button
            type="button"
            onClick={remove}
            className={styles.trash}
            disabled={!removable}
            aria-haspopup="dialog"
          >
            <Glyph name="delete" />
            {removable
              ? t("삭제", "Удалить")
              : item.author_id === uid
                ? t("프로필 사용 중", "В профиле")
                : t("작성자만 삭제", "Только автор")}
          </button>
        </div>
      </footer>
      {exporting && (
        <MediaExport item={item} close={() => setExporting(false)} />
      )}
      {editing && (
        <MediaEditor
          item={item}
          close={() => setEditing(false)}
          remove={
            removable
              ? () => {
                  setEditing(false);
                  remove();
                }
              : undefined
          }
        />
      )}
    </>
  );
}

export function MediaDetail({
  media,
  ids,
  timelineOrder,
  returnPlanId,
}: {
  media: Media;
  ids?: string[];
  timelineOrder?: Order;
  returnPlanId?: string;
}) {
  const { space, open, notify } = useRoom();
  const { t } = useLocale();
  const ref = useRef<HTMLDialogElement>(null);
  const [current, setCurrent] = useState(media.id);
  const [deleting, setDeleting] = useState<Media | null>(null);
  const order = useMemo(() => {
    // Keep swipes aligned with the grid even if a date or link changes
    // while the viewer is open on the other phone.
    if (timelineOrder) {
      return albumGroups(
        space.media,
        "전체",
        timelineOrder,
        undefined,
        space.linkedPlans,
        space.plans,
      ).records.map((m) => m.id);
    }
    if (!ids) return space.media.map((m) => m.id);
    const live = new Set(space.media.map((m) => m.id));
    return ids.filter((id) => live.has(id));
  }, [space.media, space.linkedPlans, space.plans, ids, timelineOrder]);
  const item = space.media.find((m) => m.id === current);
  const position = order.indexOf(current);
  const parent = space.plans.find((p) => p.id === returnPlanId);
  function close() {
    open(parent ? { type: "detail", id: parent.id } : null);
  }
  function step(delta: number) {
    if (position >= 0 && order[position + delta])
      setCurrent(order[position + delta]);
  }

  useLayoutEffect(() => {
    return showSheet(ref.current!);
  }, []);

  useLayoutEffect(() => {
    // The old frame's focused arrow disappears when moving to a new file.
    if (document.activeElement === document.body)
      ref.current?.focus({ preventScroll: true });
  }, [current]);

  useEffect(() => {
    // A partner may have removed the currently open item while we were viewing it.
    if (!item && !deleting) {
      notify(
        t("이 추억은 앨범에서 삭제됐어요.", "Этот файл удалён из альбома."),
      );
      open(parent ? { type: "detail", id: parent.id } : null);
    }
  }, [item, deleting, open, parent, notify, t]);

  return (
    <>
      <dialog
        ref={ref}
        aria-label={t("추억 상세", "Просмотр файла")}
        className={styles.viewer}
        onCancel={(event) => {
          event.preventDefault();
          if (event.target === event.currentTarget) close();
        }}
        onKeyDown={(event) => {
          const target = event.target as Element;
          if (
            target.closest("dialog") !== event.currentTarget ||
            target.closest("video") ||
            event.altKey ||
            event.metaKey ||
            event.ctrlKey
          )
            return;
          if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
            event.preventDefault();
            step(event.key === "ArrowLeft" ? -1 : 1);
          }
        }}
      >
        {item && (
          <Frame
            key={current}
            item={item}
            step={step}
            close={close}
            count={order.length}
            position={position}
            remove={() => setDeleting(item)}
            deleting={!!deleting}
          />
        )}
      </dialog>
      {deleting && (
        <DeleteMedia
          items={[deleting]}
          onCancel={() => setDeleting(null)}
          onDone={(removed) => {
            if (removed.includes(current)) close();
            else setDeleting(null);
          }}
        />
      )}
    </>
  );
}
