"use client";

import { useEffect, useId, useState } from "react";
import { driveCommand } from "../lib/driveClient";
import { useLocale } from "./Language";
import { useRoom } from "./room";
import styles from "./Upload.module.css";

type Settings = { connected: boolean; consented: boolean; mock: boolean };

export function useDriveNotice(enabled: boolean) {
  const { uid, space } = useRoom();
  const { t, lang } = useLocale();
  const author = space.members.find((m) => m.user_id === uid);
  const [settings, setSettings] = useState<Settings>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, retry] = useState(0);
  const noticeId = useId();
  useEffect(() => {
    if (!enabled) return;
    const refresh = (event: Event) => {
      // This form already has the verified consent response. Refreshing it
      // again could disable the submit button halfway through the next tap.
      if ((event as CustomEvent).detail !== noticeId) retry((n) => n + 1);
    };
    window.addEventListener("saitnal:consent", refresh);
    return () => window.removeEventListener("saitnal:consent", refresh);
  }, [enabled, noticeId]);
  useEffect(() => {
    setSettings(undefined);
    setFailed(false);
    setBusy(false);
    if (!enabled) return;
    const controller = new AbortController();
    setBusy(true);
    driveCommand(uid)<Settings>({ action: "settings" }, controller.signal)
      .then((data) => {
        if (
          typeof data.mock !== "boolean" ||
          typeof data.connected !== "boolean"
        )
          throw Error();
        if (!controller.signal.aborted) setSettings(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [uid, enabled, attempt]);
  async function consent() {
    if (busy) return;
    setBusy(true);
    try {
      const data = await driveCommand(uid)<Settings>({ action: "consent" });
      if (!data.connected || !data.consented) throw Error();
      setSettings(data);
      window.dispatchEvent(new CustomEvent("saitnal:consent", { detail: noticeId }));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const allowed =
    !enabled ||
    Boolean(
      !busy && !failed &&
        settings?.connected &&
        (author?.slot === 1 || (author?.slot === 2 && settings.consented)),
    );
  const disclosure =
    "Оригиналы будут храниться на Google Диске Вонсока. Он владеет хранилищем и сможет открывать твои файлы напрямую. Вход в Google не нужен. Если отключить Диск, файлы останутся у владельца, но станут недоступны в приложении. При удалении из альбома оригинал попадёт в корзину Диска.";
  return {
    allowed,
    notice: enabled && (
      <div className={styles.drive} role="status">
        {settings?.mock && (
          <strong>
            {t(
              "테스트용 Drive · 실제 Google 계정에 전송하지 않아요.",
              "Тестовый Диск · данные не отправляются в Google.",
            )}
          </strong>
        )}
        {busy ? (
          <span>{t("저장소 확인 중…", "Проверяем хранилище…")}</span>
        ) : failed || !settings?.connected ? (
          <>
            <span>
              {failed
                ? t(
                    "저장소 상태를 확인할 수 없어요.",
                    "Не удалось проверить хранилище.",
                  )
                : t(
                    "원석이 설정에서 원본 저장소를 연결해야 해요.",
                    "Вонсоку нужно подключить хранилище в настройках.",
                  )}
            </span>
            <button
              type="button"
              className="secondary"
              onClick={() => retry((n) => n + 1)}
            >
              {t("다시 확인", "Проверить снова")}
            </button>
          </>
        ) : !allowed ? (
          <>
            {settings.mock && (
              <strong>
                {t(
                  "실제 계정을 연결할 경우",
                  "При подключении настоящего аккаунта",
                )}
              </strong>
            )}
            {lang === "ko" && (
              <span>
                원본은 원석의 Google Drive에 보관되며 소유자인 원석이 직접
                열어볼 수 있어요. 야나의 Google 로그인은 필요 없어요. 연결 해제
                시 파일은 남지만 앱에서 열 수 없고, 앨범에서 삭제하면 원본은
                Drive 휴지통으로 이동해요.
              </span>
            )}
            {lang === "ru" && <span lang="ru">{disclosure}</span>}
            <button
              type="button"
              className="secondary"
              onClick={() => void consent()}
            >
              {settings.mock
                ? t("테스트 보관에 동의해요", "Согласна на тестовое хранение")
                : t("원본 보관에 동의해요", "Согласна на хранение оригиналов")}
            </button>
          </>
        ) : (
          <span>
            {settings.mock
              ? t(
                  "테스트 원본은 로컬에만 보관해요.",
                  "Тестовые оригиналы хранятся только локально.",
                )
              : t(
                  "원석의 Drive에 원본을 보관해요.",
                  "Оригиналы хранятся на Диске Вонсока.",
                )}
          </span>
        )}
      </div>
    ),
  };
}
