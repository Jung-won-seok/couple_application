"use client";
import { StoragePaused } from "../lib/r2Transfer";

import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import type { Place, Plan } from "../lib/model";
import { makeThumbnail } from "../lib/thumbnail";
import { captureDay } from "../lib/uploadDate";
import { protectWrite } from "../lib/appUpdate";
import {
  albumProvider,
  mediaLimit,
  publishMedia,
  runQueue,
  selectUploads,
  type ExcludedFile,
  type Preview,
  type UploadItem,
} from "../lib/upload";
import {
  abandonTransfer,
  albumTransport,
  finishTransfer,
  startTransfer,
} from "../lib/uploadStorage";
import { flushCleanup } from "../lib/mediaActions";
import { isDrive } from "../lib/r2Transfer";
import { useLocale } from "./Language";
import { useRoom } from "./room";
import { useDriveNotice } from "./DriveNotice";
import { Dialog, Field, Icon } from "./ui";
import styles from "./Upload.module.css";

type Prepared = { day: string; preview?: Preview };
type Job = UploadItem & {
  ready: Promise<Prepared>;
  prepared?: Prepared;
  status: "waiting" | "sending" | "failed" | "done";
  message?: string;
  percent?: number;
  bytes?: number;
  stage?: "transfer" | "verify" | "preview" | "register";
  limit?: StoragePaused["limit"];
  limited?: boolean;
};

const Picture = memo(function Picture({ job }: { job: Job }) {
  const { t } = useLocale();
  const blob = job.prepared?.preview?.blob;
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!blob) return;
    const src = URL.createObjectURL(blob);
    setUrl(src);
    return () => URL.revokeObjectURL(src);
  }, [blob]);
  const video = job.mime.startsWith("video/");
  return (
    <span className={styles.preview}>
      {url ? (
        <img alt={job.file.name + t(" 미리보기", " · миниатюра")} src={url} />
      ) : (
        <Icon name="album" />
      )}
      {video && <span>{t("영상", "Видео")}</span>}
    </span>
  );
});

type Locale = ReturnType<typeof useLocale>;
function statusMessage(text: string, { t, translate }: Locale) {
  if (text === "미리보기 준비 중") return t(text, "Подготовка миниатюры");
  if (text === "저장 완료") return t(text, "Сохранено");
  if (text === "다시 시도해 주세요.") return t(text, "Попробуй ещё раз.");
  return translate(text);
}
function statusText(job: Job, individual: boolean, locale: Locale) {
  const { t } = locale;
  if (job.limit) {
    const { description, projected, reason } = job.limit;
    const requests = reason === "a" || reason === "b";
    const unit = requests
      ? t("건", "запр.")
      : reason === "storage"
        ? t("GB", "ГБ")
        : t("GB·월", "ГБ·мес.");
    return (
      locale.translate(description) +
      (projected && projected > 0
        ? t(" 예상 ", " Прогноз ") +
          (requests ? projected : projected / 1e9).toLocaleString(
            locale.locale,
            { maximumFractionDigits: 9 },
          ) +
          " " +
          unit
        : "")
    );
  }
  if (job.status === "sending" && job.stage === "verify")
    return t("전송 완료 · 원본 확인 중", "Файл передан. Проверяем оригинал.");
  if (job.status === "sending" && job.stage === "transfer")
    return t("원본 전송 ", "Загрузка оригинала ") + (job.percent ?? 0) + "%";
  if (job.message) return statusMessage(job.message, locale);
  if (!job.prepared) return t("미리보기 준비 중", "Подготовка миниатюры");
  if (!job.prepared.preview)
    return t(
      "미리보기 불가 · 원본 저장 가능",
      "Можно сохранить оригинал без миниатюры",
    );
  const size = job.file.size / 1024;
  return (
    (individual ? locale.date(job.prepared.day, true) + " · " : "") +
    (size < 1024
      ? Math.ceil(size) + t(" KiB", " КиБ")
      : (size / 1024).toLocaleString(locale.locale, {
          maximumFractionDigits: 1,
        }) + t(" MiB", " МиБ"))
  );
}

export function Upload({
  plan,
  place,
  onSaved,
}: {
  plan?: Plan;
  place?: Place;
  onSaved?: (planId: string | null) => void;
}) {
  const { space, uid, today, open, refresh, notify } = useRoom();
  const locale = useLocale();
  const { t, translate } = locale;
  const provider = albumProvider();
  const drive = useDriveNotice(provider === "drive");
  const limit = (type: string) => mediaLimit(type, provider) / (1024 * 1024);
  const photoLimit = limit("image/jpeg");
  const movieLimit = limit("video/mp4");
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    const change = () => setOffline(!navigator.onLine);
    change();
    window.addEventListener("offline", change);
    window.addEventListener("online", change);
    return () => {
      window.removeEventListener("offline", change);
      window.removeEventListener("online", change);
    };
  }, []);
  const cid = space.couple.id;
  const transport = useMemo(
    () => albumTransport(uid, place?.id),
    [uid, place?.id],
  );
  const accept = place ? "image/*" : "image/*,video/*";
  const picker = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [day, setDay] = useState<string | null>(null);
  const [individual, setIndividual] = useState(true);
  const [busy, setBusy] = useState(false);
  const [askStop, setAskStop] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [excluded, setExcluded] = useState<ExcludedFile[]>([]);
  const active = useRef<AbortController | null>(null);
  const previews = useRef(new Map<string, AbortController>());
  const staged = useRef(new Map<string, UploadItem>());
  const sequence = useRef<Promise<unknown>>(Promise.resolve());
  const mounted = useRef(true);

  const pending = jobs.filter((job) => job.status !== "done");
  const done = jobs.length - pending.length;
  const failed = jobs.filter((job) => job.status === "failed");
  const limited = failed.some((job) => job.limited);
  const current = jobs.find((job) => job.status === "sending");
  const useFileDays = individual && pending.length > 1;
  const firstDay = pending[0]?.prepared?.day ?? plan?.start_day ?? today;

  useEffect(() => {
    mounted.current = true;
    const pending = staged.current;
    const preparing = previews.current;
    return () => {
      mounted.current = false;
      active.current?.abort();
      for (const controller of preparing.values()) controller.abort();
      // An in-flight insert will settle before save() clears its own staging.
      // iOS can terminate the sheet without confirming cancellation. A
      // verified but unattached original remains recoverable on reselection.
      if (!active.current && pending.size)
        void discard(
          uid,
          Array.from(pending.values()).filter((m) => !isDrive(m.path)),
        );
    };
  }, [uid]);

  function update(id: string, change: Partial<Job>) {
    if (mounted.current)
      setJobs((list) =>
        list.map((job) => (job.id === id ? { ...job, ...change } : job)),
      );
  }

  function append(input: HTMLInputElement) {
    const files = Array.from(input.files ?? []);
    input.value = ""; // Allow the same file to be reselected after removal.
    if (!files.length || active.current) return;
    const selection = selectUploads(
      files,
      jobs,
      cid,
      uid,
      place ? "place" : "album",
      provider,
    );
    if (selection.excluded.length)
      setExcluded((list) => [...selection.excluded, ...list]);
    const added: Job[] = selection.accepted.map((item) => {
      const { id, file, mime } = item;
      const controller = new AbortController();
      const signal = controller.signal;
      previews.current.set(id, controller);
      // Decode one file at a time. Keep only the compressed preview and
      // reuse it for the upload instead of decoding the original twice.
      const ready = sequence.current.then(async () => {
        if (signal.aborted) return { day: today };
        const day = await captureDay(file, mime, today);
        // iOS file providers may omit the type, even for .HEIC files.
        const source =
          file.type === mime ? file : file.slice(0, file.size, mime);
        const preview = await makeThumbnail(source, mime, signal).catch(
          () => undefined,
        );
        const prepared = { day, preview };
        previews.current.delete(id);
        if (!signal.aborted) update(id, { prepared });
        return prepared;
      });
      sequence.current = ready;
      return { ...item, ready, status: "waiting" };
    });
    setJobs((list) => [...list, ...added]);
  }

  function remove(job: Job) {
    if (active.current || job.status === "done") return;
    previews.current.get(job.id)?.abort();
    previews.current.delete(job.id);
    if (staged.current.delete(job.id)) void discard(uid, [job]);
    setJobs((list) => list.filter((item) => item.id !== job.id));
    if (pending.length === 1) setDay(null);
  }

  function leave() {
    open(plan && !onSaved ? { type: "detail", id: plan.id } : null);
  }

  function close() {
    if (active.current) {
      if (!stopping) setAskStop(true);
      return;
    }
    leave();
  }
  function stopTransfer() {
    setAskStop(false);
    if (active.current) {
      if (!stopping) {
        setStopping(true);
        active.current.abort();
        for (const c of previews.current.values()) c.abort();
      }
      return;
    }
    leave();
  }

  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (active.current || limited || !pending.length || !drive.allowed) return;
    const form = new FormData(e.currentTarget);
    const planId = place ? null : String(form.get("plan") ?? "") || null;
    const controller = new AbortController();
    const { signal } = controller;
    active.current = controller;
    setBusy(true);
    const completed = await runQueue(
      pending,
      signal,
      async (job) => {
        update(job.id, {
          status: "sending",
          limit: undefined,
          stage: undefined,
          percent: 0,
          bytes: 0,
          message: "미리보기 준비 중",
        });
        const prepared = await job.ready;
        signal.throwIfAborted();
        staged.current.set(job.id, job);
        startTransfer(uid, job);
        await publishMedia(
          job,
          prepared.preview,
          {
            couple_id: cid,
            day: useFileDays
              ? prepared.day
              : (day ?? (await pending[0].ready).day),
            caption: String(form.get("caption") ?? "").trim(),
            plan_id: planId,
            favorite: form.has("favorite"),
            fourcut: form.has("fourcut"),
          },
          transport,
          signal,
          (message, percent, bytes, stage) =>
            update(job.id, { message, percent, bytes, stage }),
        );
        staged.current.delete(job.id);
        finishTransfer(uid, job);
        update(job.id, { status: "done", message: "저장 완료" });
      },
      (job, error) =>
        update(job.id, {
          status: "failed",
          limit: error instanceof StoragePaused ? error.limit : undefined,
          limited: error instanceof StoragePaused && error.limited,
          message:
            error instanceof Error ? error.message : "다시 시도해 주세요.",
        }),
    );

    if (mounted.current && completed.size) await refresh().catch(() => {});
    active.current = null;
    setAskStop(false);
    if (signal.aborted) {
      if (staged.current.size)
        void discard(
          uid,
          Array.from(staged.current.values()).filter(
            (m) => mounted.current || !isDrive(m.path),
          ),
        );
      staged.current.clear();
    }
    if (!mounted.current) return;
    setBusy(false);
    if (signal.aborted || completed.size === pending.length) {
      const total = done + completed.size;
      if (total) onSaved?.(planId);
      notify(
        signal.aborted
          ? t(
              "전송을 중단했어요. 남은 " +
                (jobs.length - total) +
                "개는 다시 골라 주세요." +
                (total ? " 저장한 " + total + "개는 유지돼요." : ""),
              "Загрузка остановлена. Выбери оставшиеся файлы снова (" +
                (jobs.length - total) +
                ")." +
                (total ? " Сохранено файлов · " + total : ""),
            )
          : excluded.length
            ? t(
                total + "개 저장 완료 · 선택 시 " + excluded.length + "개 제외",
                `Сохранено ${total} · пропущено ${excluded.length}`,
              )
            : place
              ? t(
                  "사진 " + total + "장을 장소와 앨범에 저장했어요.",
                  `Добавлено в место и альбом · ${total}`,
                )
              : t(
                  total + "개를 앨범에 저장했어요.",
                  "Добавлено в альбом · " + total,
                ),
      );
      leave();
    }
  }

  return (
    <Dialog
      title={
        place
          ? t("장소 사진 올리기", "Фото места")
          : t("사진·영상 올리기", "Добавить фото и видео")
      }
      onClose={close}
      dirty={!busy && pending.length > 0}
      confirmDiscard={!busy && !done}
    >
      {askStop && busy && (
        <Dialog
          title={t("업로드를 멈출까요?", "Остановить загрузку?")}
          onClose={() => setAskStop(false)}
        >
          <div className="stack">
            <p>
              {t(
                "이미 저장한 파일은 유지돼요.",
                "Уже сохранённые файлы останутся.",
              )}
            </p>
            <button
              type="button"
              className="primary"
              autoFocus
              onClick={() => setAskStop(false)}
            >
              {t("계속 올리기", "Продолжить загрузку")}
            </button>
            <button
              type="button"
              className="secondary danger"
              onClick={stopTransfer}
            >
              {t("업로드 중단", "Остановить загрузку")}
            </button>
          </div>
        </Dialog>
      )}
      <form
        className={styles.form}
        aria-busy={busy}
        onSubmit={(e) => void protectWrite(() => save(e))}
      >
        <fieldset className={styles.fields} disabled={busy}>
          {place && (
            <div className={styles.place}>
              <Icon name="date" size={17} />
              <strong>{place.name}</strong>
              <span>
                {t(
                  "앨범에 한 번 저장하고 연결된 데이트에 함께 표시해요.",
                  "Фото появятся в альбоме и в связанных свиданиях.",
                )}
              </span>
            </div>
          )}
          <input
            ref={picker}
            type="file"
            aria-label={
              place
                ? t("장소 사진", "Фото места")
                : t("사진 또는 동영상", "Фото или видео")
            }
            multiple
            accept={accept}
            hidden
            onChange={(e) => append(e.currentTarget)}
          />
          <input
            ref={camera}
            type="file"
            aria-label={t("카메라", "Камера")}
            capture="environment"
            accept={accept}
            hidden
            onChange={(e) => append(e.currentTarget)}
          />
          <div>
            <div className={styles.pickers}>
              <button type="button" onClick={() => picker.current?.click()}>
                <Icon name="album" />
                {place
                  ? jobs.length
                    ? t("사진 더 추가", "Добавить ещё фото")
                    : t("사진 선택", "Выбрать фото")
                  : jobs.length
                    ? t("파일 더 추가", "Добавить ещё")
                    : t("사진·영상 선택", "Фото и видео")}
              </button>
              <button type="button" onClick={() => camera.current?.click()}>
                <Icon name="camera" />
                {t("카메라로 촬영", "Камера")}
              </button>
            </div>
            <p className={styles.info}>
              {place
                ? t(
                    `여러 장 선택 가능 · 한 장당 최대 ${photoLimit}MiB`,
                    `Можно выбрать несколько фото до ${photoLimit} МиБ каждое`,
                  )
                : t(
                    `사진 최대 ${photoLimit}MiB · 영상 최대 ${movieLimit}MiB`,
                    `Фото до ${photoLimit} МиБ · видео до ${movieLimit} МиБ`,
                  )}
              {provider !== "supabase" && (
                <>
                  <br />
                  {t(
                    provider === "drive"
                      ? "앱이 종료되면 같은 파일을 다시 선택해 전송을 이어가세요."
                      : "앱을 종료하면 파일을 다시 선택해야 해요.",
                    provider === "drive"
                      ? "Если приложение закроется, выбери те же файлы для продолжения."
                      : "После закрытия приложения нужно заново выбрать файлы.",
                  )}
                </>
              )}
            </p>
          </div>
          {drive.notice}
          {!!excluded.length && (
            <div className={styles.excluded}>
              <strong role="status">
                {t(
                  `저장 대상 ${jobs.length}개 · 선택 시 제외 ${excluded.length}개`,
                  `Выбрано ${jobs.length} · пропущено ${excluded.length}`,
                )}
              </strong>
              <ul
                aria-label={t(
                  "제외된 파일과 사유",
                  "Пропущенные файлы и причины",
                )}
                tabIndex={0}
              >
                {excluded.map(({ name, reason }, index) => (
                  <li key={index}>
                    <b>{name}</b> · {translate(reason)}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {jobs.length > 0 && (
            <ul
              className={styles.files}
              aria-label={t("선택한 파일", "Выбранные файлы")}
            >
              {jobs.map((job) => (
                <li key={job.id} data-state={job.status}>
                  <Picture job={job} />
                  <div>
                    <strong>{job.file.name}</strong>
                    <small>{statusText(job, useFileDays, locale)}</small>
                  </div>
                  {job.status !== "done" && !busy && (
                    <button
                      className="icon-btn"
                      type="button"
                      onClick={() => remove(job)}
                      aria-label={job.file.name + t(" 선택 해제", " · убрать")}
                    >
                      <Icon name="close" size={16} />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {pending.some((job) => job.prepared && !job.prepared.preview) && (
            <small className="muted">
              {t(
                "미리보기가 없는 파일은 이 기기에서 열리지 않을 수 있어요.",
                "Файлы без миниатюр могут не открыться на этом устройстве.",
              )}{" "}
              {place
                ? t("사진을 JPG로 바꿔 보세요.", "Попробуй формат JPG.")
                : t(
                    "사진은 JPG, 영상은 MP4(H.264)로 바꿔 보세요.",
                    "Попробуй JPG для фото и MP4 (H.264) для видео.",
                  )}
            </small>
          )}
          {pending.length > 1 && (
            <label className="check">
              <input
                type="checkbox"
                checked={individual}
                onChange={(e) => setIndividual(e.target.checked)}
              />
              {t(
                "파일별 촬영일 또는 수정일로 정리",
                "Использовать дату съёмки или изменения каждого файла",
              )}
            </label>
          )}
          {!useFileDays && (
            <Field label={t("앨범 날짜", "Дата в альбоме")}>
              <input
                type="date"
                required
                value={day ?? firstDay}
                onChange={(e) => {
                  setDay(e.target.value);
                  setIndividual(false);
                }}
              />
            </Field>
          )}
          {!place && (
            <Field label={t("연결할 데이트", "Свидание")}>
              <select name="plan" defaultValue={plan?.id ?? ""}>
                <option value="">{t("연결하지 않음", "Не привязывать")}</option>
                {space.plans
                  .filter((p) => p.kind === "date" && p.start_day)
                  .sort((a, b) => b.start_day!.localeCompare(a.start_day!))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} · {locale.date(p.start_day!, true)}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          <Field label={t("설명", "Описание")}>
            <input
              name="caption"
              maxLength={160}
              placeholder={t(
                "이 순간을 한마디로 (선택)",
                "Пара слов об этом моменте",
              )}
            />
          </Field>
          {!place && (
            <div className={styles.flags}>
              <label>
                <input type="checkbox" name="fourcut" />
                {t("인생네컷", "Фотобудка")}
              </label>
              <label>
                <input type="checkbox" name="favorite" />
                {t("즐겨찾기", "Избранное")}
              </label>
            </div>
          )}
        </fieldset>
        <div className={styles.footer}>
          {busy ? (
            <>
              <div role="status" className={styles.progress}>
                <span>
                  {t(
                    `${done} / ${jobs.length}개 저장 완료`,
                    `Сохранено ${done} / ${jobs.length}`,
                  )}
                </span>
                <span>
                  {stopping
                    ? t("전송 중단 중", "Останавливаем")
                    : offline
                      ? t("연결 대기 중", "Ждём подключения")
                      : current?.message
                        ? statusText(current, false, locale)
                        : t("목록 갱신 중", "Обновление")}
                </span>
                <progress
                  value={current?.bytes ?? (done === jobs.length ? 1 : 0)}
                  max={current?.file.size || 1}
                  aria-label={t("현재 원본 전송량", "Передано байтов")}
                />
                <small>
                  {stopping
                    ? t(
                        "이미 저장한 파일은 유지돼요.",
                        "Загруженные файлы сохранятся.",
                      )
                    : current?.file.name}
                </small>
              </div>
              <button
                className="secondary wide"
                type="button"
                disabled={stopping}
                onClick={close}
              >
                {t("업로드 취소", "Отменить загрузку")}
              </button>
            </>
          ) : (
            <>
              {!!failed.length && (
                <p role="alert">
                  {t(
                    `저장 완료 ${done}개 · 실패 ${failed.length}개`,
                    `Сохранено ${done} · ошибок ${failed.length}`,
                  )}
                  {!limited && (
                    <span>
                      {" "}
                      ·{" "}
                      {offline
                        ? t("연결 대기 중", "Ждём подключения")
                        : t("다시 보낼 수 있어요.", "Можно отправить ещё раз.")}
                    </span>
                  )}
                </p>
              )}
              {pending.length === 0 && done > 0 ? (
                <button type="button" className="primary wide" onClick={leave}>
                  {t("완료", "Готово")}
                </button>
              ) : (
                <button
                  type="submit"
                  className="primary wide"
                  disabled={
                    limited ||
                    !pending.length ||
                    !drive.allowed ||
                    (!!failed.length && offline)
                  }
                >
                  {limited
                    ? t(
                        "제한이 풀린 뒤 다시 선택해 주세요",
                        "Выбери файлы снова после снятия ограничения",
                      )
                    : failed.length === pending.length && failed.length
                      ? t(
                          "실패한 " + failed.length + "개 다시 시도",
                          "Повторить неудачные загрузки · " + failed.length,
                        )
                      : place
                        ? pending.length
                          ? t(
                              pending.length + "장 저장",
                              "Сохранить фото · " + pending.length,
                            )
                          : t("사진 저장", "Сохранить фото")
                        : t(
                            (pending.length ? pending.length + "개 " : "") +
                              "앨범에 저장",
                            "В альбом" +
                              (pending.length ? " · " + pending.length : ""),
                          )}
                </button>
              )}
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}

async function discard(uid: string, items: UploadItem[]) {
  for (const item of items) await abandonTransfer(uid, item);
  await flushCleanup(uid).catch(() => false);
}
