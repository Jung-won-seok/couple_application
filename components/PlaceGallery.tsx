"use client";

import { useLocale } from "./Language";
import { placeText } from "../lib/placeMessages";
import { useEffect, useMemo, useRef, useState } from "react";
import { previewPath } from "../lib/album";
import { db, check } from "../lib/db";
import type { Place, Media } from "../lib/model";
import { photosForPlace } from "../lib/placeLinks";
import { MediaTile } from "./MediaTile";
import { useRoom } from "./room";
import { Dialog, Icon, Notice, useAction } from "./ui";
import { useSignedUrl } from "./useSignedUrl";
import css from "./PlaceGallery.module.css";

type PlaceProps = { place: Place };
type ChoiceProps = PlaceProps & { close: () => void };

function AlbumPicker({ place, close }: ChoiceProps) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { space, refresh } = useRoom();
  const [selected, setSelected] = useState<string[]>([]);
  const [limit, setLimit] = useState(48);
  const action = useAction();
  const available = useMemo(() => {
    const linked = new Set(
      space.placeMedia.filter((l) => l.place_id === place.id).map((l) => l.media_id),
    );
    return space.media.filter((m) => !linked.has(m.id));
  }, [place.id, space.media, space.placeMedia]);
  const chosen = available.filter((m) => selected.includes(m.id));
  function connect() {
    if (!chosen.length) return;
    void action.run(async () => {
      const result = await db()
        .from("place_media")
        .insert(
          chosen.map((m) => ({
            couple_id: place.couple_id,
            place_id: place.id,
            media_id: m.id,
          })),
        );
      // Reconcile if another device just attached/deleted the same photo.
      await refresh();
      check(result);
      close();
    });
  }
  return (
    <Dialog title={t("앨범 사진·영상 선택", "Выбрать фото и видео")} onClose={() => !action.busy && close()}>
      <div className="stack">
        {available.length ? (
          <>
            <small>{t("앨범 원본을 유지하고 이 장소에 연결해요.", "Оригиналы останутся в альбоме.")}</small>
            <div className={css.picker}>
              {available.slice(0, limit).map((m) => (
                <MediaTile
                  key={m.id}
                  item={m}
                  open={() => {}}
                  selecting
                  selected={selected.includes(m.id)}
                  select={() => {
                    if (action.busy) return;
                    setSelected((ids) =>
                      ids.includes(m.id) ? ids.filter((id) => id !== m.id) : [...ids, m.id],
                    );
                  }}
                />
              ))}
              {limit < available.length && (
                <button className="link" onClick={() => setLimit(limit + 48)}>
                  {t("더 보기","Показать ещё")}
                </button>
              )}
            </div>
          </>
        ) : (
          <p>{t("추가로 연결할 항목이 없어요.", "Нет новых фото или видео.")}</p>
        )}
        <Notice text={action.error} />
        <button className="primary" disabled={action.busy || !chosen.length} onClick={connect}>
          {action.busy
            ? tr("연결 중…")
            : t(chosen.length + "개 연결하기", "Привязать · " + chosen.length)}
        </button>
      </div>
    </Dialog>
  );
}

function Detach({ linkId, close, video }: { linkId: string; close: () => void; video?: boolean }) {
  const { t } = useLocale();
  const tr = placeText(useLocale().lang);
  const { refresh } = useRoom();
  const action = useAction();
  function remove() {
    void action.run(async () => {
      // The link's UUID protects a subsequent re-attachment on another device.
      const result = await db()
        .from("place_media")
        .delete()
        .eq("id", linkId)
        .select("id")
        .maybeSingle();
      await refresh();
      if (!check(result)) throw new Error("이미 변경된 사진이에요. 다시 확인해 주세요.");
      close();
    });
  }
  return (
    <Dialog title={video ? t("이 장소에서 영상을 뺄까요?", "Убрать видео из этого места?") : tr("이 장소에서 사진을 뺄까요?")} onClose={() => !action.busy && close()}>
      <div className="stack">
        <p>
          {tr(
            "이 장소를 통해 연결된 데이트에서도 사라져요. 앨범 원본과 별도로 연결한 데이트는 그대로 남아요.",
          )}
        </p>
        <Notice text={action.error} />
        <div className={css.confirm}>
          <button className="secondary" onClick={close} disabled={action.busy}>
            {tr("취소")}
          </button>
          <button className="primary" onClick={remove} disabled={action.busy}>
            {t("이 장소에서만 빼기", "Убрать только из этого места")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}

function Slide({
  item,
  nearby,
  show,
  index,
}: {
  item: Media;
  nearby: boolean;
  show: () => void;
  index: number;
}) {
  const { lang, t } = useLocale();
  const tr = placeText(lang);
  const { url, failed } = useSignedUrl(nearby ? previewPath(item) : null);
  const [broken, setBroken] = useState("");
  return (
    <button
      className={css.slide}
      onClick={show}
      aria-label={t(`사진 ${index + 1} 크게 보기`, `Увеличить фото ${index + 1}`)}
    >
      {url && url !== broken ? (
        <img
          src={url}
          alt={item.caption}
          draggable={false}
          decoding="async"
          onError={() => setBroken(url)}
        />
      ) : failed || broken || !previewPath(item) ? (
        <>
          <Icon name="album" size={24} /> {tr("원본 보기")}
        </>
      ) : null}
    </button>
  );
}

function Carousel({ place, photos }: PlaceProps & { photos: Media[] }) {
  const tr = placeText(useLocale().lang);
  const { uid, space, open, refresh } = useRoom();
  const { t } = useLocale();
  const strip = useRef<HTMLDivElement>(null);
  const [index, setIndex] = useState(0);
  const [detach, setDetach] = useState<string>();
  const action = useAction();
  const current = photos[index];
  const attached = space.placeMedia.filter((l) => l.place_id === place.id);
  const link = attached.find((l) => l.media_id === current.id);
  const cover = attached.find((l) => l.is_cover);
  function makeCover() {
    void action.run(async () => {
      const result = await db().rpc("set_place_cover", {
        target_place: place.id,
        target_media: current.id,
        expected_cover: cover?.media_id ?? null,
      });
      await refresh();
      if (!check(result)) throw new Error("대표 사진이 변경됐어요. 다시 확인해 주세요.");
    });
  }
  function move(position: number) {
    const el = strip.current;
    if (!el) return;
    el.scrollTo({
      left: el.clientWidth * position,
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }
  // The browser scrolls the strip natively. No pointer capture competes with
  // the vertical sheet, and a rotation keeps the same snapped image.
  const indexRef = useRef(index);
  useEffect(() => {
    indexRef.current = index;
  }, [index]);
  useEffect(() => {
    const el = strip.current!;
    const ro = new ResizeObserver(() => {
      if (el.clientWidth) el.scrollLeft = el.clientWidth * indexRef.current;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <>
      <div className={css.gallery} role="group" aria-label={tr("장소 사진")}>
        <div
          ref={strip}
          className={css.strip}
          onScroll={(e) => {
            const el = e.currentTarget;
            if (!el.clientWidth) return;
            const next = Math.round(el.scrollLeft / el.clientWidth);
            setIndex(Math.max(0, Math.min(photos.length - 1, next)));
          }}
        >
          {photos.map((m, i) => (
            <Slide
              key={m.id}
              item={m}
              index={i}
              nearby={Math.abs(i - index) < 2}
              show={() => open({ type: "media", media: m, ids: photos.map((p) => p.id) })}
            />
          ))}
        </div>
        {index > 0 && (
          <button className={css.prev} aria-label={tr("이전 사진")} onClick={() => move(index - 1)}>
            <Icon name="left" size={18} />
          </button>
        )}
        {index + 1 < photos.length && (
          <button className={css.next} aria-label={tr("다음 사진")} onClick={() => move(index + 1)}>
            <Icon name="right" size={18} />
          </button>
        )}
        <span className={css.counter} aria-live="polite">
          {index + 1} / {photos.length}
        </span>
        {link?.is_cover ? (
          <span className={css.badge}>{tr("대표 사진")}</span>
        ) : (
          <button className={css.cover} disabled={action.busy} onClick={makeCover}>
            {tr("대표 사진 지정")}
          </button>
        )}
        {link && current.author_id === uid && (
          <button
            className={css.remove}
            aria-label={t("이 장소에서만 빼기", "Убрать только из этого места")}
            disabled={action.busy}
            onClick={() => setDetach(link.id)}
          >
            <Icon name="trash" size={18} />
          </button>
        )}
      </div>
      <Notice text={action.error} />
      {detach && <Detach linkId={detach} close={() => setDetach(undefined)} />}
    </>
  );
}

export function PlaceGallery({ place }: PlaceProps) {
  const {lang,t} = useLocale();
  const tr = placeText(lang);
  const { space, open, uid } = useRoom();
  const [remove, setRemove] = useState<string>();
  const links = new Map(space.placeMedia.filter(l => l.place_id === place.id).map(l => [l.media_id, l.id]));
  const videos = space.media.filter(m => m.mime.startsWith("video/") && links.has(m.id));
  const [picker, setPicker] = useState(false);
  const photos = photosForPlace(space, place.id);
  if (!space.mediaLoaded) return <p role="status">{tr("사진을 불러오고 있어요…")}</p>;
  return (
    <section className={css.section} aria-label={tr("사진 관리")}>
      {!!photos.length && (
        <Carousel key={photos.map((m) => m.id).join(",")} place={place} photos={photos} />
      )}
      {!!videos.length && (
        <div className={css.picker} aria-label={t("장소 동영상", "Видео места")}>
          {videos.map(m => <div key={m.id}>
            <MediaTile item={m} open={() => open({type: "media", media: m, ids: videos.map(v => v.id)})} />
            {uid === m.author_id && <button className="link" onClick={() => setRemove(links.get(m.id))}>{t("연결 해제", "Отвязать")}</button>}
          </div>)}
        </div>
      )}
      {remove && <Detach video linkId={remove} close={() => setRemove(undefined)} />}
      <div className={css.actions} data-empty={!photos.length}>
        <button onClick={() => open({ type: "upload", place })}>
          <Icon name="camera" size={19} /> {tr("사진 추가")}
        </button>
        <button onClick={() => setPicker(true)}>
          <Icon name="album" size={17} /> {tr("앨범에서 선택")}
        </button>
      </div>
      {picker && <AlbumPicker place={place} close={() => setPicker(false)} />}
    </section>
  );
}
