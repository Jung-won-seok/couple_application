"use client";
import { useEffect, useState } from "react";
import type { Media } from "../lib/model";
import { originalFile, shareableSize } from "../lib/mediaExport";
import { useLocale } from "./Language";
import { useSignedUrl } from "./useSignedUrl";
import { Dialog, Icon } from "./ui";

export function MediaExport({
  item,
  close,
}: {
  item: Media;
  close: () => void;
}) {
  const { t, translate } = useLocale();
  const { url, failed, retry, error } = useSignedUrl(item.path, true);
  const [file, setFile] = useState<File | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [downloadOnly, setDownloadOnly] = useState(false);
  const name = "saitnal-" + item.day + "-" + item.path.split("/").pop();
  useEffect(() => {
    if (
      !url ||
      file ||
      downloadOnly ||
      !navigator.canShare ||
      !navigator.share ||
      (item.file_size != null && !shareableSize(item.file_size))
    )
      return;
    const controller = new AbortController();
    const { signal } = controller;
    setPreparing(true);
    originalFile(url, name, item.mime, signal)
      .then((original) => {
        if (
          !signal.aborted &&
          original &&
          navigator.canShare({ files: [original] })
        )
          setFile(original);
      })
      .catch(() => {
        /* Cross-origin reads may be unavailable. Use download. */
      })
      .finally(() => {
        if (!signal.aborted) setPreparing(false);
      });
    return () => controller.abort();
  }, [url, name, item.mime, item.file_size, file, downloadOnly]);

  async function share() {
    if (!file || sharing) return;
    setSharing(true);
    try {
      await navigator.share({ files: [file] });
      close();
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "AbortError")) {
        setDownloadOnly(true);
        setFile(null);
      }
    } finally {
      setSharing(false);
    }
  }
  return (
    <Dialog title={t("원본 내보내기", "Экспорт оригинала")} onClose={close}>
      <div className="stack">
        {file ? (
          <>
            <p>
              {t(
                "공유할 앱을 직접 골라 주세요. Google Drive가 설치되어 있다면 목록에서 선택할 수 있어요.",
                "Выбери приложение для отправки. Если установлен Google Диск, поищи его в списке.",
              )}
            </p>
            <button
              type="button"
              className="primary"
              disabled={sharing}
              onClick={share}
            >
              <Icon name="arrow" /> {t("파일 공유", "Поделиться файлом")}
            </button>
          </>
        ) : (
          preparing &&
          !failed && (
            <p role="status">
              {t(
                "공유용 원본을 준비하고 있어요…",
                "Готовим оригинал для отправки…",
              )}
            </p>
          )
        )}
        <p>
          {t(
            "원본을 다운로드한 뒤 ‘파일’ 앱에서 파일을 길게 눌러 ‘이동’을 선택하세요. Drive가 연결되어 있으면 저장 위치로 고를 수 있어요.",
            "Скачай оригинал. В приложении «Файлы» зажми файл и выбери «Переместить». Если Google Диск подключён, его можно выбрать в списке.",
          )}
        </p>
        {error && (
          <p role="alert" className="error">
            {translate(error)}
          </p>
        )}
        {url ? (
          <a
            className="secondary wide"
            href={url}
            download={name}
            rel="noopener noreferrer"
            target="_blank"
          >
            {t("원본 다운로드", "Скачать оригинал")}
          </a>
        ) : failed ? (
          <button type="button" className="secondary" onClick={retry}>
            {t("다시 시도", "Повторить")}
          </button>
        ) : (
          <small role="status">{t("연결하는 중…", "Подключение…")}</small>
        )}
      </div>
    </Dialog>
  );
}
