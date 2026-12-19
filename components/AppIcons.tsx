"use client";
import { useRef, useState, useEffect, useLayoutEffect } from "react";
import { themes, themePath } from "../lib/appIcons";
import { localChoice, decodePhoto, type Choice } from "../lib/iconPhoto";
import type { Media } from "../lib/model";
import { Dialog, Icon } from "./ui";
import { IconEditor } from "./IconEditor";
import { IconGuide } from "./IconGuide";
import { useRoom } from "./room";
import { useLocale } from "./Language";
import { signMedia, useSignedUrl } from "./useSignedUrl";
import css from "./AppIcons.module.css";

function Thumb({ item, select }: { item: Media; select: () => void }) {
  const { t, date } = useLocale();
  const { url } = useSignedUrl(item.thumbnail_path);
  return (
    <button onClick={select} aria-label={item.caption || date(item.day, true)}>
      {url ? (
        <img src={url} alt="" loading="lazy" referrerPolicy="no-referrer" />
      ) : (
        <>
          <Icon name="album" />
          <small>{date(item.day)}</small>
        </>
      )}
      {item.fourcut && <b>{t("네컷", "4×")}</b>}
    </button>
  );
}
function Picker({
  select,
  cancel,
}: {
  select: (m: Media) => void;
  cancel: () => void;
}) {
  const { space } = useRoom();
  const { t } = useLocale();
  const [four, setFour] = useState(false);
  const [limit, more] = useState(24);
  const photos = space.media.filter(
    (m) => m.mime.startsWith("image/") && (!four || m.fourcut),
  );
  return (
    <div className={css.stack}>
      <div className={css.badges}>
        {[false, true].map((f) => (
          <button
            key={String(f)}
            aria-pressed={four === f}
            onClick={() => {
              setFour(f);
              more(24);
            }}
          >
            {f ? t("인생네컷", "Фотобудка") : t("사진 전체", "Все фото")}
          </button>
        ))}
      </div>
      <small>
        {t(
          "선택한 한 장만 편집용으로 불러와요. 원본은 그대로 남아요.",
          "Загрузится только выбранное фото. Оригинал сохранится.",
        )}
      </small>
      {!space.mediaLoaded ? (
        <p>{t("사진을 불러오고 있어요…", "Загрузка…")}</p>
      ) : !photos.length ? (
        <p>{t("선택할 사진이 없어요.", "Здесь пока нет фото.")}</p>
      ) : (
        <div className={css.photos}>
          {photos.slice(0, limit).map((m) => (
            <Thumb key={m.id} item={m} select={() => select(m)} />
          ))}
        </div>
      )}
      {limit < photos.length && (
        <button className="secondary" onClick={() => more(limit + 24)}>
          {t("더 보기", "Ещё")}
        </button>
      )}
      <button className="link" onClick={cancel}>
        {t("취소", "Отмена")}
      </button>
    </div>
  );
}

async function selectedPhoto(m: Media, signal: AbortSignal) {
  // Never request a batch of originals. A thumbnail is sufficient for oversized files.
  const big = (m.file_size ?? 0) > 32 * 1024 * 1024;
  const path = big ? m.thumbnail_path : m.path;
  if (!path) throw Error("size");
  const url = await signMedia(path);
  if (signal.aborted) throw Error();
  const response = await fetch(url, {
    cache: "no-store",
    credentials: "omit",
    referrerPolicy: "no-referrer",
    signal,
  });
  if (!response.ok) throw Error("read");
  if (Number(response.headers.get("content-length")) > 32 * 1024 * 1024) {
    await response.body?.cancel();
    throw Error("size");
  }
  return response.blob();
}

const fallback: Choice = { theme: "default" };
export default function AppIcons() {
  const { t, lang } = useLocale();
  const { open, space, uid } = useRoom();
  const key = space.couple.id + "/" + uid;
  const [choice, setChoice] = useState<Choice>(fallback);
  const [screen, show] = useState<"list" | "picker" | "guide" | "editor">(
    "list",
  );
  const [photo, setPhoto] = useState<HTMLCanvasElement>();
  useLayoutEffect(() => {
    if (!photo) return;
    // Free the large input canvas once replaced or closed, including on iOS.
    return () => {
      photo.width = 0;
    };
  }, [photo]);
  const [preview, setPreview] = useState("");
  const [busy, setBusy] = useState(true);
  const [note, notify] = useState("");
  const [warning, warn] = useState(false);
  const camera = useRef<HTMLInputElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const load = useRef<AbortController | null>(null);
  const top = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const sheet = top.current?.closest("dialog");
    if (sheet) sheet.scrollTop = 0;
  }, [screen, busy]);
  useEffect(() => {
    let active = true;
    localChoice(key)
      .then((v) => {
        if (active) setChoice(v);
      })
      .catch(() => {
        if (active) warn(true);
      })
      .finally(() => {
        if (active) setBusy(false);
      });
    return () => {
      active = false;
      load.current?.abort();
    };
  }, [key]);
  useLayoutEffect(() => {
    if ("theme" in choice) {
      setPreview(themePath(choice.theme) + "/192.png");
      return;
    }
    const url = URL.createObjectURL(choice.photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [choice]);
  function back() {
    setPhoto(undefined);
    notify("");
    show("list");
  }
  async function save(next: Choice) {
    setBusy(true);
    const reset = "theme" in next && next.theme === "default";
    try {
      await localChoice(key, reset ? null : next);
      warn(false);
      notify(
        reset
          ? t(
              "이 기기에서 기본값을 선택했어요. 홈 화면은 그대로예요.",
              "Значок сброшен на устройстве. Экран «Домой» не изменился.",
            )
          : "photo" in next
            ? t(
                "사진 아이콘을 이 기기에 저장했어요. 홈 화면에는 아래 방법으로 추가해 주세요.",
                "Значок сохранён на устройстве. Теперь добавь его на экран «Домой».",
              )
            : t(
                "이 기기에 저장했어요. 홈 화면 적용 방법을 확인해 주세요.",
                "Сохранено на устройстве. Следуй инструкции для экрана «Домой».",
              ),
      );
    } catch {
      warn(true);
      notify("");
    }
    setChoice(next);
    setPhoto(undefined);
    show("photo" in next ? "guide" : "list");
    setBusy(false);
  }
  async function prepare(file: File | Media) {
    if (load.current) return;
    const ctl = (load.current = new AbortController());
    setBusy(true);
    notify("");
    try {
      const blob =
        file instanceof File ? file : await selectedPhoto(file, ctl.signal);
      if (ctl.signal.aborted) return;
      const image = await decodePhoto(blob);
      if (ctl.signal.aborted) {
        image.width = 0;
        return;
      }
      setPhoto(image);
      show("editor");
    } catch (e) {
      if (!ctl.signal.aborted) {
        const code = (e as Error).message;
        notify(
          code === "heic"
            ? t(
                "이 기기에서 HEIC를 열 수 없어요. JPEG로 변환해 주세요.",
                "Этот браузер не открыл HEIC. Выбери JPEG.",
              )
            : code === "size"
              ? t("32MB 이하의 사진을 선택해 주세요.", "Выбери фото до 32 МБ.")
              : t(
                  "사진을 열지 못했어요. JPEG, PNG, WebP 사진으로 다시 시도해 주세요.",
                  "Не удалось открыть фото. Попробуй JPEG, PNG или WebP.",
                ),
        );
      }
    } finally {
      if (!ctl.signal.aborted) {
        setBusy(false);
        load.current = null;
      }
    }
  }
  function choosePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.currentTarget.files?.[0];
    e.currentTarget.value = "";
    if (file) void prepare(file);
  }
  const selected = "theme" in choice ? choice.theme : null;
  const title =
    screen === "guide"
      ? t("홈 화면 적용", "На экран Домой")
      : screen === "picker"
        ? t("커플 앨범", "Наш альбом")
        : screen === "editor"
          ? t("아이콘 편집", "Редактор")
          : t("앱 아이콘 변경", "Значок приложения");
  const index = lang === "ko" ? 1 : 2;
  const name =
    themes.find(([id]) => selected === id)?.[index] ?? t("내 사진", "Моё фото");
  return (
    <Dialog
      title={title}
      onClose={() => open(null)}
      dirty={screen === "editor" && !busy}
    >
      <div className={css.stack} ref={top}>
        {warning && (
          <p role="alert">
            {t(
              "기기 저장소에 접근할 수 없어요. 이전 선택이 남아 있을 수 있어요. 현재 그림은 내보내기만 가능해요.",
              "Хранилище недоступно. Прошлый выбор мог сохраниться. Новый значок можно только экспортировать.",
            )}
          </p>
        )}
        {note && (
          <small className={css.status} role="status">
            {note}
          </small>
        )}
        {busy && (
          <small role="status">{t("준비하고 있어요…", "Подготовка…")}</small>
        )}
        {screen === "editor" && photo ? (
          <IconEditor
            busy={busy}
            previous={preview}
            source={photo}
            cancel={back}
            save={(photo) => save({ photo })}
          />
        ) : screen === "picker" ? (
          <Picker
            select={prepare}
            cancel={() => {
              load.current?.abort();
              load.current = null;
              setBusy(false);
              back();
            }}
          />
        ) : screen === "guide" ? (
          <IconGuide choice={choice} src={preview} back={back} />
        ) : (
          <fieldset disabled={busy} className={css.stack}>
            <div className={css.hero}>
              <div className={css.phone}>
                <img
                  src={preview || undefined}
                  alt={name}
                  width="68"
                  height="68"
                />
                <span>사잇날</span>
              </div>
              <div>
                <small>
                  {t("이 기기에서 선택한 아이콘", "Выбрано на устройстве")}
                </small>
                <strong>{name}</strong>
                <button
                  className="primary"
                  onClick={() => {
                    show("guide");
                    notify("");
                  }}
                >
                  {t("홈 화면 적용 방법", "Как добавить")}
                </button>
              </div>
            </div>
            <input
              ref={input}
              hidden
              type="file"
              accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.heic,.heif"
              onChange={choosePhoto}
            />
            <input
              ref={camera}
              hidden
              type="file"
              accept="image/*"
              capture="environment"
              onChange={choosePhoto}
            />
            <h3>{t("내 사진으로 아이콘 만들기", "Значок из фото")}</h3>
            <div className={css.sources}>
              {"photo" in choice && (
                <button
                  onClick={() =>
                    prepare(
                      new File([choice.photo], "icon.png", {
                        type: "image/png",
                      }),
                    )
                  }
                >
                  <Icon name="settings" />
                  {t("저장한 아이콘 편집", "Изменить значок")}
                  <Icon name="right" />
                </button>
              )}
              <button onClick={() => input.current?.click()}>
                <Icon name="album" />
                {t("사진 보관함에서 선택", "Выбрать фото")}
                <Icon name="right" />
              </button>
              <button onClick={() => camera.current?.click()}>
                <Icon name="camera" />
                {t("사진 촬영", "Сделать снимок")}
                <Icon name="right" />
              </button>
              <button
                onClick={() => {
                  show("picker");
                  notify("");
                }}
              >
                <Icon name="album" />
                {t("커플 앨범에서 선택", "Из нашего альбома")}
                <Icon name="right" />
              </button>
            </div>
            <small>
              {t(
                "사진은 이 기기에서만 편집해요. 다른 아이콘을 저장하면 이전 선택을 덮어써요. 홈 화면은 자동으로 바뀌지 않아요.",
                "Фото обрабатывается на устройстве. Новый выбор заменит старый. Значок на экране «Домой» не изменится автоматически.",
              )}
            </small>
            <h3>{t("기본 및 테마 아이콘", "Стандартные и темы")}</h3>
            <div className={css.themes}>
              {themes.map((theme) => (
                <button
                  key={theme[0]}
                  aria-pressed={selected === theme[0]}
                  onClick={() => save({ theme: theme[0] })}
                >
                  <img
                    src={themePath(theme[0]) + "/192.png"}
                    width="68"
                    height="68"
                    alt=""
                  />
                  {theme[index]}
                  {selected === theme[0] && (
                    <i>
                      <Icon name="check" size={14} />
                    </i>
                  )}
                </button>
              ))}
            </div>
            <button
              className="secondary"
              onClick={() => save(fallback)}
              disabled={selected === "default" && !warning}
            >
              {t("기본 아이콘으로 복원", "Вернуть исходный значок")}
            </button>
          </fieldset>
        )}
      </div>
    </Dialog>
  );
}
