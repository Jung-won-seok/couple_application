"use client";
import { useRoom } from "./room";
import { useEffect, useState, useRef } from "react";
import type { BudgetSnapshot } from "../lib/server/budget";
import type { Channels } from "../lib/server/alerts";
import { db } from "../lib/db";
import { useLocale } from "./Language";
import styles from "./StorageSettings.module.css";

type Report = { snapshot: BudgetSnapshot; channels: Channels; removed: number };
type Action = "status" | "refresh" | "clean" | "subscribe" | "unsubscribe";
type DriveState = { mock: boolean; connected: boolean; stale?: number };

async function command<T>(
  uid: string,
  path: string,
  action: string,
  endpoint?: string,
): Promise<T> {
  const {
    data: { session },
  } = await db().auth.getSession();
  if (!session || session.user.id !== uid) throw Error();
  const reply = await fetch(path, {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    headers: {
      Authorization: "Bearer " + session.access_token,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action, endpoint }),
  });
  if (!reply.ok) throw Error();
  return reply.json();
}

function MockConnection({ uid }: { uid: string }) {
  const { t } = useLocale();
  const [drive, setDrive] = useState<DriveState>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    void command<DriveState>(uid, "/api/drive", "settings")
      .then((state) => {
        if (current) setDrive(state);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, [uid]);
  async function change() {
    if (!drive?.mock || busy) return;
    setBusy(true);
    try {
      setDrive(
        await command(
          uid,
          "/api/drive",
          drive.connected ? "disconnect" : "connect",
        ),
      );
      window.dispatchEvent(new Event("saitnal:consent"));
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.connection}>
      <b>{t("모의 Drive · 로컬 전용", "Тестовый Диск · локально")}</b>
      <p>
        {t(
          "실제 Google 계정과 연결되지 않아요.",
          "Подключение к реальному аккаунту Google отключено.",
        )}
      </p>
      {drive?.mock && (
        <button type="button" disabled={busy} onClick={() => void change()}>
          {drive.connected
            ? t("모의 연결 해제", "Отключить тестовый Диск")
            : t("모의 Drive 연결", "Подключить тестовый Диск")}
        </button>
      )}
      {!!drive?.stale && (
        <p role="alert">
          {t("24시간 넘게 남은 임시 파일", "Временные файлы старше 24 часов")} ·{" "}
          {drive.stale}{" "}
          {t(
            "원본 보관과 앨범 등록 상태를 확인하고, 전송이 멈췄다면 같은 파일을 다시 선택해 주세요.",
            "Проверьте оригинал и запись в альбоме. Если передача остановилась, выберите тот же файл ещё раз.",
          )}
        </p>
      )}
      {failed && (
        <p role="alert">
          {t(
            "로컬 Drive 설정을 확인해 주세요.",
            "Проверьте настройки локального Диска.",
          )}
        </p>
      )}
    </section>
  );
}

function SizeReport({ data }: { data: Report }) {
  const { t, locale } = useLocale();
  const { snapshot: s, channels } = data;
  const fmt = (n: number) => n.toLocaleString(locale);
  const gb = (value: number) =>
    value > 0 && value < 1e6
      ? "<" + fmt(0.001) + t(" GB", " ГБ")
      : fmt(Math.floor(value / 1e6) / 1000) + t(" GB", " ГБ");
  const time = (value: string | null) =>
    value
      ? new Date(value).toLocaleString(locale, {
          timeZone: "Asia/Seoul",
          month: "short",
          day: "numeric",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        })
      : "—";
  const title: Record<string, string> = {
    storage: t("현재 저장량", "Сейчас"),
    monthly: t("기간 누적", "За период"),
    forecast: t("월말 예상", "Прогноз"),
    a: "Class A",
    b: "Class B",
    unknown: t("집계 중단", "Нет данных"),
    expired: t("미완료 작업", "Незавершённое задание"),
  };
  const monthly = (n: number) => gb(n) + t("·월", "·мес.");
  const metric = (metric: string, n: number) =>
    metric === "a" || metric === "b"
      ? fmt(n)
      : metric === "monthly" || metric === "forecast"
        ? monthly(n)
        : gb(n);
  const recovery: Record<string, string> = {
    storage: t(
      "예약을 포함해 7GB 이하로 줄면 새 업로드가 재개돼요.",
      "Новые загрузки возобновятся при объёме до 7 ГБ с резервом.",
    ),
    monthly: t(
      "다음 청구 기간 또는 사용량 정정 후 저장을 재개해요.",
      "Запись возобновится в новом периоде или после уточнения данных.",
    ),
    forecast: t(
      "재계산한 예상량이 9GB·월 미만이어야 해요.",
      "Прогноз должен снизиться до уровня меньше 9 ГБ·мес.",
    ),
    a: t(
      "다음 청구 기간 또는 집계 정정까지 쓰기와 목록 조회를 멈춰요.",
      "Запись и запросы списков приостановлены до нового периода или пересчёта.",
    ),
    b: t(
      "다음 청구 기간 또는 집계 정정까지 R2 읽기를 멈춰요.",
      "Чтение из R2 приостановлено до нового периода или пересчёта.",
    ),
    unknown: t(
      "계정 전체 사용량을 다시 확인할 때까지 신규 요청을 멈춰요.",
      "Новые запросы приостановлены до проверки использования всего аккаунта.",
    ),
  };
  const stages: Record<string, string> = {
    warning: t("80% 경고", "Предупреждение 80%"),
    blocked: t("90% 차단", "Блокировка 90%"),
    projected: t("초과 예상으로 거절", "Прогноз превышения"),
    failure: t("확인 필요", "Нужна проверка"),
    recovered: t("회복", "Восстановлено"),
  };
  const delivery: Record<string, string> = {
    sent: t("발송", "Отправлено"),
    failed: t("실패", "Ошибка"),
    retry: t("재시도 대기", "Повтор позже"),
    sending: t("발송 중", "Отправка"),
  };
  const rows: [string, number, number, number][] = [
    ["storage", s.bytes, s.reserved, 10_000_000_000],
    ["monthly", s.monthly, 0, 10_000_000_000],
    ["forecast", s.forecast, 0, 10_000_000_000],
    ["a", s.a, s.reservedA, 1_000_000],
    ["b", s.b, s.reservedB, 10_000_000],
  ];
  const reasons = Array.from(
    new Set([...s.blocked, ...(s.stale ? ["unknown"] : [])]),
  );
  return (
    <>
      <div className={styles.meta}>
        <b>R2 Standard · {t("한국 시간", "Сеул")}</b>
        <p>
          {time(s.periodStart)} — {time(s.periodEnd)}
        </p>
        <p>
          {t("마지막 집계", "Синхронизация")} · {time(s.lastSync)}
        </p>
        {s.stale && (
          <p>
            <b>{t("확인 불가", "Нет данных")} · </b>
            {s.staleReason === "period"
              ? t("청구 기간이 바뀌었어요.", "Начался новый расчётный период.")
              : s.staleReason === "expired"
                ? t(
                    "마지막 집계 이후 시간이 너무 지났어요.",
                    "Последние данные устарели.",
                  )
                : t(
                    "계정 전체 집계를 검증할 수 없어요.",
                    "Не удалось проверить данные всего аккаунта.",
                  )}
          </p>
        )}
      </div>
      {!!reasons.length && (
        <div className={styles.limit} role="alert">
          {reasons.map((key) => (
            <p key={key}>
              <b>{title[key] ?? key}</b> · {recovery[key] ?? recovery.unknown}
            </p>
          ))}
        </div>
      )}
      {!s.stale &&
        rows.map(([key, used, reserved, total]) => {
          const sum = used + reserved,
            limit = (total * 9) / 10;
          const stage =
            sum >= limit || reasons.includes(key)
              ? "blocked"
              : sum >= total * 0.8
                ? "warning"
                : sum >= total * 0.7
                  ? "info"
                  : "normal";
          return (
            <div key={key} className={styles.meter} data-stage={stage}>
              <div>
                <b>{title[key]}</b>
                <strong>
                  {metric(key, sum)} ·{" "}
                  {fmt(Math.floor((sum * 1000) / total) / 10)}%
                </strong>
              </div>
              <progress
                aria-label={title[key]}
                value={Math.min(sum, total)}
                max={total}
              />
              {(key === "storage" || reserved > 0) && (
                <p>
                  {t("사용", "Занято")} {metric(key, used)} ·{" "}
                  {t("예약", "Резерв")} {metric(key, reserved)}
                </p>
              )}
              <p>
                {stage === "blocked"
                  ? t("차단 · ", "Блокировка · ")
                  : stage === "warning"
                    ? t("경고 · ", "Внимание · ")
                    : stage === "info"
                      ? t("안내 · ", "Справка · ")
                      : ""}
                {t("90% 차단선까지", "До порога 90%")}{" "}
                {metric(key, Math.max(0, limit - sum))}
              </p>
            </div>
          );
        })}
      {!s.stale && (
        <dl className={styles.breakdown}>
          {[
            [t("썸네일·포스터", "Миниатюры и обложки"), s.categories.poster],
            [t("영상 재생본", "Копии для просмотра"), s.categories.playback],
            [t("임시 파일", "Временные файлы"), s.categories.temporary],
            [t("기타·외부", "Остальное"), s.categories.other],
            [t("재생본 정리량", "Освобождено"), s.clearedBytes],
          ].map(([name, bytes]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>{gb(Number(bytes))}</dd>
            </div>
          ))}
        </dl>
      )}
      <section>
        <b>{t("최근 알림", "Недавние уведомления")}</b>
        {s.alerts.length === 0 && (
          <p>{t("새 알림이 없어요.", "Уведомлений нет.")}</p>
        )}
        <ol className={styles.history}>
          {s.alerts.map((event) => (
            <li key={event.id}>
              <b>
                {title[event.metric]} · {stages[event.stage]}
              </b>
              {rows.some(([key]) => key === event.metric) &&
                " · " + metric(event.metric, event.value)}
              <p>{time(event.at)}</p>
              {channels.delivery
                .filter((entry) => entry.id === event.id)
                .map((entry) => (
                  <span key={entry.channel}>
                    {entry.channel === "push"
                      ? t("푸시", "Пуш")
                      : t("메일", "Почта")}{" "}
                    · {delivery[entry.result]}{" "}
                  </span>
                ))}
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}

// Only ask for a matching row ID if the album index is not loaded yet.
// This lookup uses the signed-in user's RLS, never an R2 read or listing.
function useR2Files() {
  const { space } = useRoom();
  const [known, setKnown] = useState<boolean>();
  const cid = space.couple.id;
  const revision = space.couple.media_revision;
  useEffect(() => {
    if (space.mediaLoaded) return;
    let active = true;
    void (async () => {
      try {
        const results = await Promise.all(
          ["r2", "drive"].map((provider) =>
            db()
              .from("media")
              .select("id")
              .eq("couple_id", cid)
              .like("path", "%/" + provider + "/%")
              .limit(1),
          ),
        );
        if (active)
          setKnown(
            results.some((r) => r.data?.length)
              ? true
              : results.some((r) => r.error)
                ? undefined
                : false,
          );
      } catch {
        if (active) setKnown(undefined);
      }
    })();
    return () => {
      active = false;
    };
  }, [cid, revision, space.mediaLoaded]);
  return space.mediaLoaded
    ? space.media.some((m) => ["r2", "drive"].includes(m.path.split("/")[2]))
    : known;
}
function Dashboard({ uid }: { uid: string }) {
  const { t, locale } = useLocale();
  const r2Files = useR2Files();
  const [data, setData] = useState<Report>();
  const [verified, setVerified] = useState<BudgetSnapshot>();
  function receive(report: Report) {
    setData(report);
    if (!report.snapshot.stale && report.snapshot.lastSync)
      setVerified(report.snapshot);
  }
  const [busy, setBusy] = useState(true);
  const [status, setStatus] = useState<"failed" | "push" | "clean" | "">("");
  const [registration, setRegistration] = useState<ServiceWorkerRegistration>();
  useEffect(() => {
    let alive = true;
    if ("serviceWorker" in navigator && "PushManager" in window)
      void navigator.serviceWorker.ready
        .then((sw) => {
          if (alive) setRegistration(sw);
        })
        .catch(() => {});
    void command<Report>(uid, "/api/storage", "status")
      .then((report) => {
        if (alive) receive(report);
      })
      .catch(() => {
        if (alive) setStatus("failed");
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [uid]);
  const [device, setDevice] = useState<"on" | "off" | "denied" | "unknown">(
    "unknown",
  );
  useEffect(() => {
    if (!registration || !("Notification" in window)) return;
    let active = true;
    const check = () =>
      void registration.pushManager
        .getSubscription()
        .then((sub) => {
          if (active)
            setDevice(
              Notification.permission === "denied"
                ? "denied"
                : sub && Notification.permission === "granted"
                  ? "on"
                  : "off",
            );
        })
        .catch(() => {
          if (active) setDevice("unknown");
        });
    check();
    window.addEventListener("focus", check);
    return () => {
      active = false;
      window.removeEventListener("focus", check);
    };
  }, [registration, busy]);
  async function run(action: Action) {
    if (busy) return;
    setBusy(true);
    if (status !== "failed") setStatus("");
    try {
      let endpoint: string | undefined;
      if (action === "subscribe") {
        if (!registration || !data?.channels.pushKey) throw Error();
        const raw = data.channels.pushKey
          .replaceAll("-", "+")
          .replaceAll("_", "/");
        // Subscribe directly inside the user's tap. Safari requires a visible gesture.
        endpoint = (
          await registration.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: Uint8Array.from(atob(raw), (c) =>
              c.charCodeAt(0),
            ),
          })
        ).endpoint;
      }
      const result = await command<Report>(
        uid,
        "/api/storage",
        action,
        endpoint,
      );
      receive(result);
      setStatus("");
      if (action === "unsubscribe") {
        const subscription = await registration?.pushManager.getSubscription();
        await subscription?.unsubscribe();
      }
      if (action === "clean") setStatus("clean");
    } catch {
      setStatus(action === "subscribe" ? "push" : "failed");
    } finally {
      setBusy(false);
    }
  }
  const channels = data?.channels;
  return (
    <div className={styles.body}>
      <p>
        <b>{t("새 원본", "Новые оригиналы")}</b> ·{" "}
        {process.env.NEXT_PUBLIC_SAITNAL_STORAGE === "drive"
          ? t("모의 Drive", "Тестовый Диск")
          : process.env.NEXT_PUBLIC_SAITNAL_STORAGE === "r2"
            ? "R2"
            : "Supabase"}
      </p>
      <p>
        {r2Files === undefined
          ? t(
              "기존 R2 파일 확인 중 또는 확인 불가",
              "Проверяем файлы R2 или данные недоступны",
            )
          : r2Files
            ? t(
                "이 앨범의 기존 R2 파일도 계정 사용량에 포함돼요.",
                "Ранее загруженные файлы R2 входят в общий расход.",
              )
            : t(
                "앨범에 R2를 쓰는 파일이 없어요. 아래는 계정 전체 사용량이에요.",
                "В альбоме нет файлов R2. Ниже расход всего аккаунта.",
              )}
      </p>
      {status === "failed" && (
        <p role="alert">
          {t("현재 사용량 확인 불가", "Текущий расход неизвестен")}
        </p>
      )}
      {(status === "failed" || data?.snapshot.stale) && verified?.lastSync && (
        <p>
          <b>{t("이전 확인값", "Последние подтверждённые данные")}</b>
          {" · " +
            new Date(verified.lastSync).toLocaleString(locale, {
              timeZone: "Asia/Seoul",
            }) +
            " KST"}
          <br />
          {t("저장량과 예약", "Объём с резервом")} ·{" "}
          {(verified.bytes + verified.reserved).toLocaleString(locale)} B
          <br />
          Class A · {(verified.a + verified.reservedA).toLocaleString(locale)}
          {" / "}Class B ·{" "}
          {(verified.b + verified.reservedB).toLocaleString(locale)}
        </p>
      )}
      <div className={styles.actions}>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run("refresh")}
        >
          {t("사용량 다시 확인", "Обновить данные")}
        </button>
        <button
          type="button"
          disabled={
            busy ||
            !data ||
            status === "failed" ||
            data.snapshot.stale ||
            data.snapshot.blocked.includes("b")
          }
          onClick={() => void run("clean")}
        >
          {t("안전한 재생 캐시 정리", "Очистить кэш просмотра")}
        </button>
      </div>
      {data?.snapshot.blocked.includes("b") && (
        <p>
          {t(
            "파일 확인에 필요한 읽기 한도가 회복되면 재생본을 정리할 수 있어요.",
            "Для очистки нужно проверить файлы. Она станет доступна после восстановления лимита чтения.",
          )}
        </p>
      )}
      <p role="status">
        {busy
          ? t("확인 중…", "Проверка…")
          : status === "failed"
            ? t(
                "사용량을 확인하지 못했어요. 서버 설정과 연결을 확인해 주세요.",
                "Не удалось проверить данные. Проверьте соединение и настройки сервера.",
              )
            : status === "push"
              ? t(
                  "푸시를 켜지 못했어요. 홈 화면 앱의 알림 권한을 확인해 주세요.",
                  "Проверьте разрешение на уведомления приложения на экране «Домой».",
                )
              : status === "clean"
                ? t("정리된 재생본", "Освобождено") +
                  " · " +
                  data?.removed.toLocaleString(locale) +
                  " B"
                : null}
      </p>
      {data && status !== "failed" && <SizeReport data={data} />}
      {process.env.NEXT_PUBLIC_SAITNAL_STORAGE === "drive" && (
        <MockConnection uid={uid} />
      )}
      {channels && (
        <section className={styles.connection}>
          <b>{t("알림 수신", "Получение уведомлений")}</b>
          <p>
            {t("앱 내 이력", "История в приложении")} ·{" "}
            {channels.email
              ? t("이메일 켜짐", "Почта включена")
              : t("이메일 꺼짐", "Почта отключена")}
          </p>
          {device === "denied" ? (
            <p>
              {t(
                "이 기기 설정에서 알림을 허용해 주세요.",
                "Разреши уведомления в настройках устройства.",
              )}
            </p>
          ) : channels.subscribed && device === "on" ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run("unsubscribe")}
            >
              {t("휴대폰 푸시 끄기", "Отключить пуши")}
            </button>
          ) : channels.pushKey && registration ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void run("subscribe")}
            >
              {t("이 휴대폰에서 알림 받기", "Получать пуши на телефоне")}
            </button>
          ) : (
            <p>
              {t(
                "푸시는 서버 설정과 홈 화면 앱이 필요해요.",
                "Для пушей настройте сервер и приложение на экране «Домой».",
              )}
            </p>
          )}
        </section>
      )}
    </div>
  );
}

export function StorageSettings({
  uid,
  initialOpen,
}: {
  uid: string;
  initialOpen: boolean;
}) {
  const { t } = useLocale();
  const [open, setOpen] = useState(initialOpen);
  const panel = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (!initialOpen) return;
    const focus = () => {
      const el = panel.current;
      if (!el) return;
      (
        el.querySelector(
          '[role="alert"],[data-stage="blocked"],[data-stage="warning"]',
        ) ?? el
      ).scrollIntoView({ block: "start" });
    };
    const watch = new MutationObserver(focus);
    if (panel.current)
      watch.observe(panel.current, { childList: true, subtree: true });
    focus();
    const timeout = setTimeout(() => watch.disconnect(), 2500);
    return () => {
      clearTimeout(timeout);
      watch.disconnect();
    };
  }, [initialOpen]);
  return (
    <details
      ref={panel}
      open={open}
      className={styles.panel}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>{t("저장소 관리", "Управление хранилищем")}</summary>
      {open && <Dashboard key={uid} uid={uid} />}
    </details>
  );
}

// Changing upload consent never grants access to usage or operator controls.
export function DriveConsentSettings({ uid }: { uid: string }) {
  const { t } = useLocale();
  const [consented, setConsented] = useState<boolean>();
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let alive = true;
    function update() {
      void command<DriveState & { consented: boolean }>(
        uid,
        "/api/drive",
        "settings",
      )
        .then((data) => {
          if (alive) {
            setConsented(data.consented);
            setFailed(false);
          }
        })
        .catch(() => {
          if (alive) setFailed(true);
        });
    }
    update();
    window.addEventListener("saitnal:consent", update);
    return () => {
      alive = false;
      window.removeEventListener("saitnal:consent", update);
    };
  }, [uid]);
  async function revoke() {
    if (!consented || busy) return;
    setBusy(true);
    try {
      const state = await command<{ consented: boolean }>(
        uid,
        "/api/drive",
        "revoke",
      );
      setConsented(state.consented);
      setFailed(false);
      window.dispatchEvent(new Event("saitnal:consent"));
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className={styles.connection}>
      <b>{t("테스트 원본 보관 동의", "Согласие на тестовое хранение")}</b>
      <p>
        {t(
          "실제 Google Drive로 전송되지 않아요.",
          "Файлы не отправляются на Google Диск.",
        )}
      </p>
      {consented && (
        <>
          <p>
            {t(
              "동의를 취소하면 다음 업로드 때 다시 물어봐요. 이미 시작한 전송과 저장된 파일은 유지돼요.",
              "Если отозвать согласие, при следующей загрузке мы спросим снова. Уже начатые передачи и сохранённые файлы останутся.",
            )}
          </p>
          <button type="button" disabled={busy} onClick={() => void revoke()}>
            {t("동의 취소", "Отозвать согласие")}
          </button>
        </>
      )}
      {consented === false && (
        <p>
          {t(
            "새 파일을 올리기 전에 동의를 요청할게요.",
            "Мы запросим согласие перед загрузкой новых файлов.",
          )}
        </p>
      )}
      {failed && (
        <p role="alert">
          {t(
            "동의 상태를 확인하지 못했어요.",
            "Не удалось проверить согласие.",
          )}
        </p>
      )}
    </section>
  );
}

// A small, private reminder on the "Us" tab. Storage failure never blocks the
// rest of the app; opening settings is how the owner sees the full audit log.
export function StorageNotice({ uid }: { uid: string }) {
  const { t } = useLocale();
  const { open } = useRoom();
  const files = useR2Files();
  const [severity, setSeverity] = useState<"paused" | "warning">();
  useEffect(() => {
    let active = true;

    function update() {
      if (document.hidden) return;
      void command<Report>(uid, "/api/storage", "status")
        .then(({ snapshot: s }) => {
          if (!active) return;
          const paused = s.stale || !!s.blocked.length;
          const warning =
            s.bytes + s.reserved >= 8e9 ||
            Math.max(s.monthly, s.forecast) >= 8e9 ||
            s.a + s.reservedA >= 8e5 ||
            s.b + s.reservedB >= 8e6 ||
            s.alerts[0]?.stage === "projected";
          setSeverity(paused ? "paused" : warning ? "warning" : undefined);
        })
        .catch(() => {
          if (active) setSeverity("paused");
        });
    }
    update();
    document.addEventListener("visibilitychange", update);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", update);
    };
  }, [uid]);
  if (
    files === false &&
    !["drive", "r2"].includes(process.env.NEXT_PUBLIC_SAITNAL_STORAGE ?? "")
  )
    return null;
  return severity ? (
    <div className={styles.limit} role="status">
      <p>
        {severity === "paused"
          ? t(
              "R2 사용량이나 제한 상태를 확인해 주세요.",
              "Проверь расход и ограничения R2.",
            )
          : t(
              "저장소 사용량을 확인해 주세요.",
              "Проверьте расход ресурсов хранилища.",
            )}{" "}
        <button
          className="soft"
          onClick={() => open({ type: "settings", storage: true })}
        >
          {t("저장소 확인", "Открыть хранилище")}
        </button>
      </p>
    </div>
  ) : null;
}
