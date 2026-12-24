"use client";
import { useEffect, useState } from "react";
import { albumProvider } from "../lib/upload";
import { useRoom } from "./room";
import { driveCommand } from "../lib/driveClient";
import { useLocale } from "./Language";
import styles from "./StorageSettings.module.css";

type State = {
  connected: boolean;
  consented: boolean;
  mock: boolean;
  needsAuth?: boolean;
  quota?: { used: number | null; total: number | null } | null;
  summary?: {
    originals: number;
    posters: number;
    playback: number;
    pending: number;
    legacy: number;
    migrated: number;
  };
  url?: string;
};
function useDriveSettings(uid: string, enabled: boolean, manage: boolean) {
  const [state, setState] = useState<State>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const c = new AbortController();
    setBusy(true);
    setFailed(false);
    setState(undefined);
    driveCommand(uid)<State>(
      { action: "settings", kind: manage ? "manage" : "notice" },
      c.signal,
    )
      .then((data) => {
        if (!c.signal.aborted) setState(data);
      })
      .catch(() => {
        if (!c.signal.aborted) setFailed(true);
      })
      .finally(() => {
        if (!c.signal.aborted) setBusy(false);
      });
    return () => c.abort();
  }, [uid, enabled, manage, refresh]);
  async function run(action: "connect" | "disconnect" | "revoke" | "consent") {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    try {
      const result = await driveCommand(uid)<State>({ action });
      if (action === "connect" && result.url) {
        const link = new URL(result.url);
        if (
          link.protocol !== "https:" ||
          !/^\/oauth\/start\/[\w-]{43}$/.test(link.pathname)
        )
          throw Error();
        window.location.assign(link.href);
        return;
      }
      setRefresh((n) => n + 1);
    } catch {
      setFailed(true);
      setBusy(false);
    }
  }
  return { state, busy, failed, run, refresh: () => setRefresh((n) => n + 1) };
}

export function StorageSettings({
  uid,
  initialOpen = false,
}: {
  uid: string;
  initialOpen?: boolean;
}) {
  const { t, locale } = useLocale();
  const [opened, show] = useState(initialOpen);
  const [confirm, ask] = useState(false);
  const enabled = albumProvider() === "drive";
  const canConnect = enabled || process.env.NEXT_PUBLIC_SAITNAL_STORAGE === "connect-drive";
  const { state, busy, failed, run, refresh } = useDriveSettings(
    uid,
    opened && canConnect,
    true,
  );
  if (!canConnect)
    return (
      <details open={opened} onToggle={(e) => show(e.currentTarget.open)} className={styles.panel}>
        <summary>{t("저장소 관리", "Управление хранилищем")}</summary>
        <div className={styles.body}>
          <strong>{t("Google Drive 연결 준비 중", "Подключение Google Диска пока недоступно")}</strong>
          <p>{t(
            "지금은 사진과 영상을 기존 Supabase 저장소에 보관해요. 파일 하나당 최대 50MB까지 올릴 수 있어요.",
            "Пока фото и видео сохраняются в Supabase. Размер одного файла — до 50 МБ.",
          )}</p>
          <p>{t(
            "미디어 서버 설정이 끝나면 여기에서 Google 계정을 연결할 수 있어요. 기존 파일은 자동으로 이동하지 않아요.",
            "После настройки сервера здесь можно будет подключить аккаунт Google. Старые файлы не переносятся автоматически.",
          )}</p>
        </div>
      </details>
    );
  const q = state?.quota;
  const totals = state?.summary;
  const size = (n: number | null) =>
    n === null
      ? "—"
      : new Intl.NumberFormat(locale, { maximumFractionDigits: 2 }).format(
          n >= 1e9 ? n / 1e9 : n / 1e6,
        ) + (n >= 1e9 ? t(" GB", " ГБ") : t(" MB", " МБ"));
  return (
    <details
      open={opened}
      onToggle={(e) => show(e.currentTarget.open)}
      className={styles.panel}
    >
      <summary>{t("저장소 관리", "Управление хранилищем")}</summary>
      <div className={styles.body}>
        <strong>
          Google Drive {state?.mock && t("· 로컬 테스트", "· локальный тест")}
        </strong>
        {!enabled && (
          <p>
            {t(
              "현재 새 파일은 Supabase에 저장돼요.",
              "Сейчас новые файлы сохраняются в Supabase.",
            )}
          </p>
        )}
        <p role="status">
          {busy
            ? t("확인 중…", "Проверяем…")
            : failed
              ? t(
                  "연결 상태를 확인하지 못했어요. 설정과 네트워크를 확인해 주세요.",
                  "Не удалось проверить подключение. Проверь настройки и сеть.",
                )
              : state?.needsAuth
                ? t(
                    "Google 연결을 다시 확인해 주세요.",
                    "Проверь подключение к Google.",
                  )
                : state?.connected
                  ? t("연결됨", "Подключено")
                  : t("연결 안 됨", "Не подключено")}
        </p>
        {state && (
          <>
            {q && (
              <p>
                {t("Google 계정 전체 사용량", "Использовано в аккаунте Google")}{" "}
                · {size(q.used)} / {size(q.total)}
              </p>
            )}
            {totals && (
              <dl>
                <dt>{t("사잇날 원본", "Оригиналы в Саитналь")}</dt>
                <dd>{size(totals.originals)}</dd>
                <dt>{t("썸네일 · 포스터", "Миниатюры и обложки")}</dt>
                <dd>{size(totals.posters)}</dd>
                <dt>{t("영상 재생본", "Видео для просмотра")}</dt>
                <dd>{size(totals.playback)}</dd>
                <dt>{t("처리 대기 · 실패", "В очереди или с ошибкой")}</dt>
                <dd>{totals.pending}</dd>
                <dt>{t("이전 대상 · 완료", "К переносу · перенесено")}</dt>
                <dd>
                  {totals.legacy} · {totals.migrated}
                </dd>
              </dl>
            )}
            <p>
              {t(
                "원석의 계정만 연결해요. 두 사람이 올린 파일을 원석이 Drive에서 직접 열 수 있어요. 기존 파일은 자동 이전되지 않아요.",
                "Подключается только аккаунт Вонсока. Он сможет открывать ваши общие файлы на Диске. Старые файлы автоматически не переносятся.",
              )}
            </p>
            <button
              className="primary"
              type="button"
              disabled={busy}
              onClick={() => void run("connect")}
            >
              {state.connected
                ? t("다시 연결", "Подключить заново")
                : t("Google Drive 연결", "Подключить Google Диск")}
            </button>
            {state.connected && !confirm && (
              <button
                className="secondary"
                type="button"
                disabled={busy}
                onClick={() => ask(true)}
              >
                {t("연결 해제", "Отключить")}
              </button>
            )}
            {confirm && state.connected && (
              <>
                <p>
                  {t(
                    "Drive 파일은 남지만 두 사람 모두 사잇날에서 해당 파일을 열거나 새로 올릴 수 없게 돼요.",
                    "Файлы останутся на Диске. Вы оба потеряете доступ к ним и загрузке через приложение.",
                  )}
                </p>
                <button
                  className="secondary"
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    ask(false);
                    void run("disconnect");
                  }}
                >
                  {t("연결 해제 확인", "Подтвердить отключение")}
                </button>
                <button
                  className="secondary"
                  type="button"
                  onClick={() => ask(false)}
                >
                  {t("취소", "Отмена")}
                </button>
              </>
            )}
          </>
        )}
        <button
          className="secondary"
          type="button"
          onClick={refresh}
          disabled={busy}
        >
          {t("사용량 다시 확인", "Обновить данные")}
        </button>
      </div>
    </details>
  );
}
export function DriveConsentSettings({ uid }: { uid: string }) {
  const { t } = useLocale();
  const { state, busy, failed, run, refresh } = useDriveSettings(
    uid,
    true,
    false,
  );
  return (
    <details className={styles.panel}>
      <summary>{t("앨범 저장 동의", "Согласие на хранение файлов")}</summary>
      <div className={styles.body}>
        <p>
          {t(
            "원본과 미리보기는 원석의 Google Drive에 저장돼요. 원석이 직접 열 수 있고, 동의를 철회해도 기존 파일은 남아요.",
            "Оригиналы и миниатюры хранятся на Google Диске Вонсока. Он сможет их открывать. Отзыв согласия не удалит прежние файлы.",
          )}
        </p>
        {failed ? (
          <button type="button" className="secondary" onClick={refresh}>
            {t("다시 확인", "Проверить снова")}
          </button>
        ) : (
          state && (
            <button
              type="button"
              className="secondary"
              disabled={busy || (!state.consented && !state.connected)}
              onClick={() => void run(state.consented ? "revoke" : "consent")}
            >
              {state.consented
                ? t("업로드 동의 철회", "Отозвать согласие")
                : t("저장에 동의해요", "Согласна на хранение")}
            </button>
          )
        )}
      </div>
    </details>
  );
}

export function StorageNotice({ uid }: { uid: string }) {
  const { open, uid: current } = useRoom();
  const { t } = useLocale();
  if (current !== uid) return null;
  return (
    <button
      type="button"
      className="secondary"
      onClick={() => open({ type: "settings", storage: true })}
    >
      {t("Google Drive · 저장소 관리", "Google Диск · Хранилище")}
    </button>
  );
}
