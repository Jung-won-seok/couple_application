"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { bucket, check, message } from "../lib/db";
export const paths = {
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
export function Art() {
  return (
    <div className="print-art" aria-hidden="true">
      <span className="paper paper-back">
        <i className="orb" />
      </span>
      <span className="paper paper-front">
        <i className="petals" />
        <i className="paper-rule" />
      </span>
      <span className="tape" />
    </div>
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
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    const previous = document.activeElement;
    el?.showModal();
    const old = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      el?.close();
      document.body.style.overflow = old;
      if (previous instanceof HTMLElement) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label={title}
      className="dialog"
    >
      <div className="dialog-head">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="닫기"
        >
          <Icon name="close" />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function Field({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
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
      await work();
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
  return text ? (
    <p className="error" role="alert">
      {text}
    </p>
  ) : null;
}
export function SignedMedia({
  path,
  mime,
  alt,
  className = "",
  onOpen,
}: {
  path: string;
  mime: string;
  alt: string;
  className?: string;
  onOpen?: () => void;
}) {
  const [url, setUrl] = useState(""),
    [error, setError] = useState(false),
    [attempt, retry] = useState(0);
  useEffect(() => {
    let active = true;
    setUrl("");
    setError(false);
    const sign = async () => {
      try {
        const data = check(await bucket().createSignedUrl(path, 3600));
        if (!data) throw new Error("미디어 링크를 열 수 없어요.");
        if (active) {
          setUrl(data.signedUrl);
          setError(false);
        }
      } catch {
        if (active) setError(true);
      }
    };
    void sign();
    const timer = setInterval(sign, 50 * 60 * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [path, attempt]);
  if (error)
    return (
      <button
        type="button"
        className="media-fallback"
        onClick={() => retry((n) => n + 1)}
      >
        미디어 다시 열기
      </button>
    );
  if (!url)
    return (
      <span
        className={"media-loading " + className}
        aria-label="미디어 불러오는 중"
      />
    );
  if (mime.startsWith("video/"))
    return (
      <video
        controls
        playsInline
        preload="metadata"
        className={className}
        src={url}
        aria-label={alt}
      />
    );
  const photo = (
    <img
      className={className}
      src={url}
      loading="lazy"
      alt={alt}
      onError={() => setError(true)}
    />
  );
  return onOpen ? (
    <button
      type="button"
      className="photo-open"
      aria-label={alt + " 크게 보기"}
      onClick={onOpen}
    >
      {photo}
    </button>
  ) : (
    photo
  );
}
