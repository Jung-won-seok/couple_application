"use client";
import { useEffect, useRef, useState } from "react";
import { durationText } from "../lib/album";
import type { Media } from "../lib/model";
import { Icon } from "./ui";
import { useLocale } from "./Language";
import { useSignedUrl } from "./useSignedUrl";
import styles from "./Album.module.css";

export function MediaTile({
  item,
  open,
  selecting,
  selected,
  locked,
  select,
  hold,
}: {
  item: Media;
  open: () => void;
  selecting?: boolean;
  selected?: boolean;
  locked?: boolean;
  select?: () => void;
  hold?: () => void;
}) {
  const { t } = useLocale();
  const root = useRef<HTMLButtonElement>(null);
  const [visible, setVisible] = useState(false);
  const [broken, setBroken] = useState("");
  const [loaded, setLoaded] = useState(false);
  const video = item.mime.startsWith("video/");
  const path = item.thumbnail_path;
  const { url, failed, retry } = useSignedUrl(
    visible ? path : null,
    false,
    "original",
    root,
  );
  const timer = useRef<number | undefined>(undefined);
  const pressed = useRef(false);
  const start = useRef({ x: 0, y: 0 });
  function cancel() {
    window.clearTimeout(timer.current);
  }
  useEffect(() => {
    const el = root.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => setVisible(entry.isIntersecting),
      { rootMargin: "0px" },
    );
    io.observe(el);
    return () => {
      cancel();
      io.disconnect();
    };
  }, []);
  const title =
    item.caption || (video ? t("동영상", "Видео") : t("사진", "Фото"));
  const fallback = failed || !path || (url && url === broken);
  return (
    <button
      type="button"
      ref={root}
      data-media={item.id}
      className={"photo-open " + styles.tile}
      aria-label={
        title +
        (selecting
          ? locked
            ? t(" · 삭제할 수 없음", " · нельзя удалить")
            : t(" 선택", " · выбрать")
          : t(" 크게 보기", " · открыть"))
      }
      aria-pressed={selecting ? !!selected : undefined}
      aria-disabled={selecting && locked ? true : undefined}
      data-selected={!!selected}
      onPointerDown={(event) => {
        cancel();
        pressed.current = false;
        if (
          !hold ||
          selecting ||
          locked ||
          event.button !== 0 ||
          !event.isPrimary
        )
          return;
        start.current = { x: event.clientX, y: event.clientY };
        timer.current = window.setTimeout(() => {
          pressed.current = true;
          hold();
        }, 550);
      }}
      onPointerMove={(e) => {
        if (
          Math.hypot(e.clientX - start.current.x, e.clientY - start.current.y) >
          8
        )
          cancel();
      }}
      onPointerCancel={cancel}
      onPointerUp={cancel}
      onPointerLeave={cancel}
      onContextMenu={(e) => {
        if (hold && !locked) e.preventDefault();
      }}
      onClick={(e) => {
        if (pressed.current && e.detail) {
          pressed.current = false;
          return;
        }
        if (selecting) {
          if (!locked) select?.();
          return;
        }
        open();
      }}
    >
      {!fallback && url && (
        <img
          src={url}
          decoding="async"
          loading="lazy"
          draggable={false}
          data-loaded={loaded}
          alt=""
          onLoad={() => setLoaded(true)}
          onError={() => {
            if (!broken) {
              setBroken("retry");
              retry();
            } else setBroken(url);
          }}
        />
      )}
      {fallback && (
        <span className={styles.placeholder}>
          <Icon name={video ? "play" : "album"} size={24} />
          {failed
            ? t("지금은 볼 수 없어요", "Просмотр временно недоступен")
            : video
              ? t("동영상 보기", "Видео")
              : t("원본 보기", "Оригинал")}
        </span>
      )}
      {(video || item.fourcut) && <span className={styles.fade} />}
      {video && (
        <span className={styles.movie}>
          <Icon name="play" size={12} />
          {durationText(item.duration)}
        </span>
      )}
      {item.fourcut && (
        <span className={styles.strip} aria-label={t("인생네컷", "Фотобудка")}>
          <i />
          <i />
          <i />
          <i />
        </span>
      )}
      {item.favorite && (
        <span className={styles.star} aria-label={t("즐겨찾기", "Избранное")}>
          <Icon name="heart" size={18} />
        </span>
      )}
      {selecting && (
        <span className={styles.tick}>
          {locked ? (
            <Icon name="lock" size={14} />
          ) : selected ? (
            <Icon name="check" size={17} />
          ) : null}
        </span>
      )}
    </button>
  );
}
