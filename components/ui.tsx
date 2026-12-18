"use client";
import { showSheet } from "./dialogStack";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { message } from "../lib/db";
import { protectWrite } from "../lib/appUpdate";
import { useSignedUrl } from "./useSignedUrl";
import { LanguageSwitch, useLocale } from "./Language";
export const paths = {
  trash: "M3 6h18M10 10v7m4-7v7M5 6l1.2 14a1 1 0 0 0 1 1h9.6a1 1 0 0 0 1-1L19 6M9 6V3h6v3",
  check: "M5 12l4.5 4.5L19 7",
  sort: "M7 20V4M3 8l4-4 4 4M17 4v16m-4-4 4 4 4-4",
  filter: "M3 5h18M6 12h12M9 19h6",
  share: "M8 9H4v12h16V9h-4M12 15V2M7 7l5-5 5 5",
  play: "M6 4l13 8-13 8z",
  home: "M3 11l9-8 9 8M5 10v10h5v-6h4v6h5V10",
  calendar: "M4 6h16v15H4zM8 3v6m8-6v6M4 11h16",
  date: "M12 21s8-6.1 8-12a8 8 0 0 0-16 0c0 5.9 8 12 8 12z M14.5 9a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0",
  album: "M3 4h18v16H3zM3 17l5-6 4 4 3-3 6 6M16 8h.01",
  us: "M8.5 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM2 21v-2a6.5 6.5 0 0 1 13 0v2M16 4a4 4 0 0 1 0 8m2 2a6 6 0 0 1 4 6",
  heart:
    "M20.8 5.7a5.4 5.4 0 0 0-8.8 1.5 5.4 5.4 0 0 0-8.8-1.5c-2.4 2.7-1.4 6 1 8.4L12 21l7.8-6.9c2.4-2.4 3.4-5.7 1-8.4z",
  plus: "M12 5v14M5 12h14",
  arrow: "M4 12h15m-6-6 6 6-6 6",
  right: "M9 5l7 7-7 7",
  left: "M15 5l-7 7 7 7",
  close: "M5 5l14 14M5 19 19 5",
  camera: "M3 7h4l2-3h6l2 3h4v13H3zM16 13a4 4 0 1 1-8 0 4 4 0 0 1 8 0",
  spark: "m12 2 2.6 7.4L22 12l-7.4 2.6L12 22l-2.6-7.4L2 12l7.4-2.6z",
  music: "M9 18V6l11-2v12M9 18a3 3 0 1 1-3-3h3m11 1a3 3 0 1 1-3-3h3",
  flag: "M5 22V3m0 1c5-4 9 4 15 0v11c-6 4-10-4-15 0",
  gift: "M3 8h18v5H3zM5 13v8h14v-8M12 8v13M12 8S4 9 6 4c2-4 6 4 6 4zm0 0s8 1 6-4c-2-4-6 4-6 4z",
  cards: "M3 5l10-2 3 15-10 2zM13 5h7v16H9",
  settings: "M4 7h16M4 17h16M8 4v6m8 4v6",
  lock: "M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3",
  clock: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v5l3 2",
  book: "M2 5c4-2 7-2 10 0 3-2 6-2 10 0v15c-4-2-7-2-10 0-3-2-6-2-10 0zM12 5v15",
};
export type IconName = keyof typeof paths;
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Brand() {
  return (
    <span className="brand">
      <span className="mark" aria-hidden="true">
        <i />
        <i />
      </span>
      사잇날
    </span>
  );
}
export function Empty({
  icon,
  title,
  children,
  action,
}: {
  icon: IconName;
  title: string;
  children?: ReactNode;
  action?: ReactNode;
}) {
  return (
    <div className="empty">
      <span className="empty-icon">
        <Icon name={icon} size={25} />
      </span>
      <strong>{title}</strong>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}
export function Section({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="section">
      <div className="section-head">
        <h2>{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}
export function Dialog({
  title,
  onClose,
  children,
  confirmDiscard,
  dirty,
  hasLanguagePicker = false,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  confirmDiscard?: boolean;
  dirty?: boolean;
  hasLanguagePicker?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const { t, label, failed } = useLocale();
  const changed = useRef(false);
  function close() {
    if (
      (dirty || (confirmDiscard && changed.current)) &&
      !window.confirm(
        t(
          "저장하지 않은 내용이 있어요. 작성 중인 내용을 버릴까요?",
          "Есть несохранённые изменения. Закрыть без сохранения?",
        ),
      )
    )
      return;
    onClose();
  }
  useEffect(() => {
    return showSheet(ref.current!);
  }, []);
  return (
    <dialog
      ref={ref}
      onClick={(event) => {
        const sheet = event.currentTarget;
        if (event.target !== sheet) return;
        const rect = sheet.getBoundingClientRect();
        if (
          event.clientX < rect.left ||
          event.clientX > rect.right ||
          event.clientY < rect.top ||
          event.clientY > rect.bottom
        )
          close();
      }}
      onChangeCapture={() => {
        changed.current = true;
      }}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        close();
      }}
      aria-label={title}
      className="dialog"
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        {!hasLanguagePicker && <LanguageSwitch compact />}
        <button type="button" className="icon-btn" onClick={close} aria-label={label("닫기")}>
          <Icon name="close" />
        </button>
      </div>
      {failed && !hasLanguagePicker && (
        <p role="alert" className="error">
          {t("언어를 저장하지 못했어요.", "Не удалось сохранить язык.")}
        </p>
      )}
      {children}
    </dialog>
  );
}
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  );
}
export function useAction() {
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const lock = useRef(false);
  async function run(work: () => Promise<void>) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await protectWrite(work);
    } catch (e) {
      setError(message(e));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return { busy, error, run };
}
export function Notice({ text }: { text: string }) {
  const { translate } = useLocale();
  return text ? (
    <p className="error" role="alert">
      {translate(text)}
    </p>
  ) : null;
}
export function SignedMedia({
  path,
  alt,
  className = "",
}: {
  path: string;
  alt: string;
  className?: string;
  mime: string;
}) {
  const { url, failed, retry } = useSignedUrl(path, false, "poster");
  const { t } = useLocale();
  const [broken, setBroken] = useState("");
  if (failed || broken === url)
    return (
      <button
        type="button"
        className="media-fallback"
        onClick={() => {
          setBroken("");
          retry();
        }}
      >
        {t("사진 다시 열기", "Открыть фото снова")}
      </button>
    );
  if (!url)
    return (
      <span
        className={"media-loading " + className}
        aria-label={t("사진 불러오는 중", "Загрузка фото")}
      />
    );
  return (
    <img src={url} alt={alt} className={className} loading="lazy" onError={() => setBroken(url)} />
  );
}
