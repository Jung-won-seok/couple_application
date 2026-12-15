"use client";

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
import { useRoom } from "./room";
import { Dialog, Field, Icon } from "./ui";
import styles from "./Upload.module.css";

type Prepared = { day: string; preview?: Preview };
type Job = UploadItem & {
  ready: Promise<Prepared>;
  prepared?: Prepared;
  status: "waiting" | "sending" | "failed" | "done";
  message?: string;
};

const Picture = memo(function Picture({ job }: { job: Job }) {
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
        <img alt={job.file.name + " 미리보기"} src={url} />
      ) : (
        <Icon name="album" />
      )}
      {video && <span>영상</span>}
    </span>
  );
});

function statusText(job: Job, individual: boolean) {
  if (job.message) return job.message;
  if (!job.prepared) return "미리보기 준비 중";
  if (!job.prepared.preview) return "미리보기 불가 · 원본 저장 가능";
  const size = job.file.size / 1024;
  return (
    (individual ? job.prepared.day + " · " : "") +
    (size < 1024 ? Math.ceil(size) + "KB" : (size / 1024).toFixed(1) + "MB")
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
      if (!active.current && pending.size)
        void discard(uid, Array.from(pending.values()));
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
    if (active.current || !pending.length) return;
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
        update(job.id, { status: "sending", message: "미리보기 준비 중" });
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
          (message) => update(job.id, { message }),
        );
        staged.current.delete(job.id);
        finishTransfer(uid, job);
        update(job.id, { status: "done", message: "저장 완료" });
      },
      (job, error) =>
        update(job.id, {
          status: "failed",
          message:
            error instanceof Error ? error.message : "다시 시도해 주세요.",
        }),
    );

    if (mounted.current && completed.size) await refresh().catch(() => {});
    active.current = null;
    if (signal.aborted) {
      if (staged.current.size)
        void discard(uid, Array.from(staged.current.values()));
      staged.current.clear();
    }
    if (!mounted.current) return;
    setBusy(false);
    if (signal.aborted || completed.size === pending.length) {
      const total = done + completed.size;
      if (total) onSaved?.(planId);
      notify(
        signal.aborted
          ? "전송을 중단했어요." +
              (total ? " 저장한 " + total + "개는 유지돼요." : "")
          : excluded.length
            ? total + "개 저장 완료 · 선택 시 " + excluded.length + "개 제외"
            : place
              ? "사진 " + total + "장을 장소와 앨범에 저장했어요."
              : total + "개를 앨범에 저장했어요.",
      );
      leave();
    }
  }

  return (
    <Dialog
      title={place ? "장소 사진 올리기" : "사진·영상 올리기"}
      onClose={close}
      dirty={!busy && pending.length > 0}
      confirmDiscard={!busy && !done}
    >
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
              <span>앨범에 한 번 저장하고 연결된 데이트에 함께 표시해요.</span>
            </div>
          )}
          <input
            ref={picker}
            type="file"
            aria-label={place ? "장소 사진" : "사진 또는 동영상"}
            multiple
            accept={accept}
            hidden
            onChange={(e) => append(e.currentTarget)}
          />
          <input
            ref={camera}
            type="file"
            aria-label="카메라"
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
                    ? "사진 더 추가"
                    : "사진 선택"
                  : jobs.length
                    ? "파일 더 추가"
                    : "사진·영상 선택"}
              </button>
              <button type="button" onClick={() => camera.current?.click()}>
                <Icon name="camera" />
                카메라로 촬영
              </button>
            </div>
            <p className={styles.info}>
              {place
                ? "여러 장 선택 가능 · 한 장당 최대 50MB"
                : "하루 업로드 개수 제한 없음 · 파일당 최대 50MB"}
            </p>
          </div>
          {!!excluded.length && (
            <div className={styles.excluded}>
              <strong role="status">
                저장 대상 {jobs.length}개 · 선택 시 제외 {excluded.length}개
              </strong>
              <ul aria-label="제외된 파일과 사유" tabIndex={0}>
                {excluded.map(({ name, reason }, index) => (
                  <li key={index}>
                    <b>{name}</b> · {reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {jobs.length > 0 && (
            <ul className={styles.files} aria-label="선택한 파일">
              {jobs.map((job) => (
                <li key={job.id} data-state={job.status}>
                  <Picture job={job} />
                  <div>
                    <strong>{job.file.name}</strong>
                    <small>{statusText(job, useFileDays)}</small>
                  </div>
                  {job.status !== "done" && !busy && (
                    <button
                      className="icon-btn"
                      type="button"
                      onClick={() => remove(job)}
                      aria-label={job.file.name + " 선택 해제"}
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
              미리보기가 없는 파일은 이 기기에서 열리지 않을 수 있어요.{" "}
              {place
                ? "사진을 JPG로 바꿔 보세요."
                : "사진은 JPG, 영상은 MP4(H.264)로 바꿔 보세요."}
            </small>
          )}
          {pending.length > 1 && (
            <label className="check">
              <input
                type="checkbox"
                checked={individual}
                onChange={(e) => setIndividual(e.target.checked)}
              />
              파일별 촬영일 또는 수정일로 정리
            </label>
          )}
          {!useFileDays && (
            <Field label="앨범 날짜">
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
            <Field label="연결할 데이트">
              <select name="plan" defaultValue={plan?.id ?? ""}>
                <option value="">연결하지 않음</option>
                {space.plans
                  .filter((p) => p.kind === "date" && p.start_day)
                  .sort((a, b) => b.start_day!.localeCompare(a.start_day!))
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.title} · {p.start_day}
                    </option>
                  ))}
              </select>
            </Field>
          )}
          <Field label="설명">
            <input
              name="caption"
              maxLength={160}
              placeholder="이 순간을 한마디로 (선택)"
            />
          </Field>
          {!place && (
            <div className={styles.flags}>
              <label>
                <input type="checkbox" name="fourcut" />
                인생네컷
              </label>
              <label>
                <input type="checkbox" name="favorite" />
                즐겨찾기
              </label>
            </div>
          )}
        </fieldset>
        <div className={styles.footer}>
          {busy ? (
            <>
              <div role="status" className={styles.progress}>
                <span>
                  {done} / {jobs.length}개 저장 완료
                </span>
                <span>
                  {stopping
                    ? "전송 중단 중"
                    : current?.message || "목록 갱신 중"}
                </span>
                <progress
                  value={done}
                  max={jobs.length}
                  aria-label="전체 저장 진행"
                />
                <small>
                  {stopping
                    ? "이미 저장한 파일은 유지돼요."
                    : current?.file.name}
                </small>
              </div>
              <button
                className="secondary wide"
                type="button"
                disabled={stopping}
                onClick={close}
              >
                업로드 취소
              </button>
            </>
          ) : (
            <>
              {!!failed.length && (
                <p role="alert">
                  {done}개 저장 완료 · {failed.length}개 실패
                  <br />
                  {failed.every((job) => job.message === failed[0].message)
                    ? failed[0].message
                    : "파일 목록에서 각각의 실패 사유를 확인해 주세요."}
                </p>
              )}
              {pending.length === 0 && done > 0 ? (
                <button type="button" className="primary wide" onClick={leave}>
                  완료
                </button>
              ) : (
                <button
                  type="submit"
                  className="primary wide"
                  disabled={!pending.length}
                >
                  {failed.length === pending.length && failed.length
                    ? "실패한 " + failed.length + "개 다시 시도"
                    : place
                      ? pending.length
                        ? pending.length + "장 저장"
                        : "사진 저장"
                      : (pending.length ? pending.length + "개 " : "") +
                        "앨범에 저장"}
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
