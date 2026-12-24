"use client";
import dynamic from "next/dynamic";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { check, configured, db, message, readSpace, ReadAccessError } from "../lib/db";
import { useWelcome } from "./useWelcome";
import type { Space } from "../lib/model";
import { Gate, Locked, Settings } from "./Account";
import { Icon, Brand, type IconName } from "./ui";
import {
  RoomContext,
  type Tab,
  type Panel,
  type BrowseState,
  type PlaceSession,
} from "./room";
import type { QuizSession } from "../lib/quiz";
import { Home, Calendar, Dates } from "./Views";
import { PlanEditor, PlanDetail } from "./Plans";
import { Album } from "./Album";
import { Upload } from "./Upload";
import { MediaDetail } from "./MediaDetail";
import { clearMediaCache } from "./useSignedUrl";
import { retryAbandoned } from "../lib/uploadStorage";
import { flushCleanup, RETRY_CLEANUP } from "../lib/mediaActions";
import { Together } from "./Together";
import { useAppUpdate } from "./Pwa";
import { LanguageContext, LanguageSwitch, useLanguage } from "./Language";
import type { Label } from "../lib/language";
const AppIcons = dynamic(() => import("./AppIcons"), { ssr: false });
const tabs: { id: Tab; label: Label; icon: IconName }[] = [
  { id: "home", label: "홈", icon: "home" },
  { id: "calendar", label: "캘린더", icon: "calendar" },
  { id: "date", label: "데이트", icon: "date" },
  { id: "album", label: "앨범", icon: "album" },
  { id: "us", label: "우리", icon: "us" },
];
function currentTab() {
  return tabs.find((t) => "#" + t.id === location.hash)?.id ?? "home";
}
export default function Saitnal() {
  const [uid, setUid] = useState<string | null | undefined>(
      configured ? undefined : null,
    ),
    [space, setSpace] = useState<Space | null | undefined>(undefined);
  const [tab, setTab] = useState<Tab>("home"),
    [initialDay, setInitialDay] = useState<string>(),
    [albumPlanId, setAlbumPlanId] = useState<string | null>(),
    [panel, open] = useState<Panel | null>(null),
    [error, setError] = useState(""),
    [denied, setDenied] = useState(false),
    [toast, notify] = useState("");
  const welcome = useWelcome(uid, space, tab === "home" && !panel);
  const homeScroll = useRef<number | undefined>(undefined);
  const placeSession = useRef<PlaceSession | null>(null);
  const browsing = useRef<BrowseState>({});
  const quizSession = useRef<QuizSession | null>(null);
  useLayoutEffect(() => {
    if (tab === "home" && homeScroll.current !== undefined) {
      window.scrollTo({ top: homeScroll.current, behavior: "instant" });
      homeScroll.current = undefined;
    } else if (tab !== "album") homeScroll.current = undefined;
  }, [tab]);
  const generation = useRef(0),
    user = useRef<string | null>(null);
  const loaded = useRef<Space | null | undefined>(undefined),
    needAlbum = useRef(false),
    running = useRef<Promise<void> | null>(null),
    queued = useRef(false);
  useEffect(() => {
    const tabChanged = () => {
      const next = currentTab();
      if (next !== "calendar") setInitialDay(undefined);
      if (next !== "album") setAlbumPlanId(undefined);
      setTab(next);
      open(null);
    };
    tabChanged();
    window.addEventListener("hashchange", tabChanged);
    let sessionKnown = false;
    const sub = configured
      ? db().auth.onAuthStateChange((event, session) => {
          const next = session?.user.id ?? null;
          // Supabase can emit SIGNED_IN before INITIAL_SESSION on a reload.
          const restoring = !sessionKnown;
          sessionKnown = true;
          if (user.current !== next) {
            // A PIN challenge after an offline reload can resume a public tab.
            // Explicit sign-out always clears navigation and any pending intent.
            if (event === "SIGNED_OUT") {
              setStorageIntent(false);
              setTab("home");
              history.replaceState(history.state, "", "#home");
            }
            if (
              !restoring &&
              next &&
              event === "SIGNED_IN" &&
              !["#calendar", "#album"].includes(location.hash)
            ) {
              setTab("home");
              if (location.hash)
                history.replaceState(history.state, "", "#home");
            }
            generation.current++;
            needAlbum.current = false;
            homeScroll.current = undefined;
            placeSession.current = null;
            quizSession.current = null;
            browsing.current = {};
            clearMediaCache();
            setInitialDay(undefined);
            setAlbumPlanId(undefined);
            user.current = next;
            loaded.current = undefined;
            running.current = null;
            queued.current = false;
            setSpace(undefined);
            open(null);
            setError("");
            notify("");
          }
          setUid(next);
        }).data.subscription
      : null;
    return () => {
      sub?.unsubscribe();
      window.removeEventListener("hashchange", tabChanged);
    };
  }, []);
  const failedRead = useRef(false);
  const refresh = useCallback(() => {
    if (!uid || user.current !== uid) return Promise.resolve();
    if (running.current) {
      queued.current = true;
      return running.current;
    }
    const seq = generation.current;
    const work = (async () => {
      try {
        do {
          queued.current = false;
          const data = await readSpace(uid, needAlbum.current, loaded.current);
          if (seq !== generation.current || user.current !== uid) return;
          const previous = loaded.current?.media;
          if (previous && previous !== data?.media) {
            const ids = new Set(data?.media.map((m) => m.id));
            clearMediaCache(
              previous
                .filter((m) => !ids.has(m.id))
                .flatMap((m) => [m.path, m.thumbnail_path]),
            );
          }
          if (loaded.current?.couple.id !== data?.couple.id) {
            placeSession.current = null;
            quizSession.current = null;
            browsing.current = {};
            setInitialDay(undefined);
          }
          failedRead.current = false;
          loaded.current = data;
          setSpace(data);
          setError("");
        } while (queued.current);
      } catch (e) {
        if (seq === generation.current && user.current === uid) {
          failedRead.current = true;
          setDenied(e instanceof ReadAccessError);
          setError(message(e));
        }
        // A mutation followed by a failed read has already committed. Retry
        // the read via the sync banner, never ask the user to resubmit it.
      }
    })();
    const job = work.finally(() => {
      if (seq === generation.current) running.current = null;
    });
    running.current = job;
    return job;
  }, [uid]);
  useEffect(() => {
    if (
      !uid ||
      (tab !== "album" &&
        tab !== "date" &&
        panel?.type !== "icons" &&
        panel?.type !== "detail" &&
        panel?.type !== "media") ||
      needAlbum.current
    )
      return;
    needAlbum.current = true;
    void refresh();
  }, [uid, tab, panel?.type, refresh]);
  useEffect(() => {
    if (!uid) return;
    let timer: number | undefined;
    let active = true;
    async function clean() {
      window.clearTimeout(timer);
      if (!active || !navigator.onLine) return;
      await retryAbandoned(uid!);
      if (active) await flushCleanup(uid!);
    }
    function later(event: Event) {
      if ((event as CustomEvent<string>).detail !== uid || !active) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(clean, 60_000);
    }
    window.addEventListener(RETRY_CLEANUP, later);
    void clean();
    window.addEventListener("online", clean);
    return () => {
      active = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", clean);
      window.removeEventListener(RETRY_CLEANUP, later);
    };
  }, [uid]);
  useEffect(() => {
    if (!uid) return;
    let active = true;
    const sync = () => {
      void poll();
    };
    if (!loaded.current && !running.current) void refresh();
    let checking = false;
    async function poll() {
      if (!active || document.hidden || running.current || checking) return;
      checking = true;
      try {
        const v = check(
          await db().from("couples").select("id,revision").maybeSingle(),
        );
        if (!active || uid !== user.current) return;
        if (
          failedRead.current ||
          loaded.current === undefined ||
          (needAlbum.current && !loaded.current?.mediaLoaded) ||
          v?.id !== loaded.current?.couple.id ||
          v?.revision !== loaded.current?.couple.revision
        )
          await refresh();
        else setError("");
      } catch (e) {
        if (active) {
          setDenied(e instanceof ReadAccessError);
          setError(message(e));
        }
      } finally {
        checking = false;
      }
    }
    const timer = setInterval(() => void poll(), 12000);
    window.addEventListener("focus", sync);
    window.addEventListener("online", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", sync);
      window.removeEventListener("online", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [uid, refresh]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => notify(""), 3300);
    return () => clearTimeout(t);
  }, [toast]);
  function go(t: Tab, options?: { day?: string; albumPlanId?: string | null }) {
    if (tab === "home" && t === "album" && options?.albumPlanId)
      homeScroll.current = window.scrollY;
    open(null);
    setInitialDay(options?.day);
    setAlbumPlanId(options?.albumPlanId);
    setTab(t);
    if (location.hash !== "#" + t) location.hash = t;
    window.scrollTo({ top: 0 });
  }
  const language = useLanguage(
    space?.members.find((m) => m.user_id === uid),
    refresh,
  );
  const { t, translate, label } = language;
  const update = useAppUpdate(language);
  useLayoutEffect(() => {
    notify("");
  }, [tab, language.lang]);
  const [storageIntent, setStorageIntent] = useState(false);
  useEffect(() => {
    const result = new URLSearchParams(location.search).get("drive");
    if (result && ["connected","cancelled","failed"].includes(result)) {
      setStorageIntent(true);
      if (result!=="connected") notify(result==="cancelled"
        ? language.t("Google 연결을 취소했어요.","Подключение к Google отменено.")
        : language.t("Drive 연결을 완료하지 못했어요. 기존 계정으로 다시 시도해 주세요.","Не удалось подключить Диск. Попробуй снова с прежним аккаунтом."));
      history.replaceState(history.state, "", "/#home");
    }
    if (location.hash === "#storage") {
      setStorageIntent(true);
      history.replaceState(history.state, "", "#home");
    }
    if (!("serviceWorker" in navigator)) return;
    const receive = (e: MessageEvent) => {
      if (e.origin === location.origin && e.data?.type === "open-storage")
        setStorageIntent(true);
    };
    navigator.serviceWorker.addEventListener("message", receive);
    return () =>
      navigator.serviceWorker.removeEventListener("message", receive);
  }, []);
  useEffect(() => {
    if (!("serviceWorker" in navigator) || language.busy) return;
    let live = true;
    const send = () =>
      void navigator.serviceWorker.ready
        .then((reg) => {
          if (live) reg.active?.postMessage({ displayLanguage: language.lang });
        })
        .catch(() => {});
    send();
    navigator.serviceWorker.addEventListener("controllerchange", send);
    return () => {
      live = false;
      navigator.serviceWorker.removeEventListener("controllerchange", send);
    };
  }, [language.lang, language.busy, uid]);
  useEffect(() => {
    if (!storageIntent || !uid || !space) return;
    if (space.members.find((m) => m.user_id === uid)?.slot !== 1) {
      setStorageIntent(false);
      return;
    }
    if (panel) return;
    const attempt = () => {
      if (document.querySelector("dialog[open]")) return;
      setStorageIntent(false);
      open({ type: "settings", storage: true });
    };
    const observer = new MutationObserver(attempt);
    observer.observe(document.body, {
      attributes: true,
      attributeFilter: ["open"],
      childList: true,
      subtree: true,
    });
    attempt();
    return () => observer.disconnect();
  }, [storageIntent, uid, space, panel]);
  if (uid === null)
    return (
      <LanguageContext.Provider value={language}>
        <Gate />
      </LanguageContext.Provider>
    );
  if (uid === undefined || space === undefined)
    return (
      <main className="loading-screen">
        <Brand />
        <p role="status">
          {translate(error) ||
            t("둘의 공간을 열고 있어요…", "Открываем наш уголок…")}
        </p>
        {error && (
          <button
            className="secondary"
            onClick={() => void refresh().catch(() => {})}
          >
            {t("다시 불러오기", "Загрузить ещё раз")}
          </button>
        )}
      </main>
    );
  if (!space || space.members.length !== 2)
    return (
      <LanguageContext.Provider value={language}>
        <Locked />
      </LanguageContext.Provider>
    );
  return (
    <LanguageContext.Provider value={language}>
      <RoomContext.Provider
        value={{
          space,
          uid,
          today: welcome.today,
          refresh,
          syncError: error ? (denied ? "permission" : "unavailable") : "",
          open,
          go,
          notify,
          browsing,
          placeSession,
          quizSession,
        }}
      >
        <div className="shell">
          <header className="app-head">
            <button
              onClick={() => go("home")}
              aria-label={t("사잇날 홈", "Главная страница")}
            >
              <Brand />
            </button>
            <LanguageSwitch compact />
            <button
              className="account-button"
              onClick={() => open({ type: "settings" })}
            >
              <Icon name="us" size={17} />
              <span className="pair-names">
                {space.members.map((m) => m.nickname).join(" · ")}
              </span>
              <Icon name="settings" size={15} />
              <span className="sr-only">
                {t("프로필 설정", "Настройки профиля")}
              </span>
            </button>
          </header>
          <main className="app-main" id="main">
            {!panel && tab !== "us" && update.banner}
            {!panel && language.failed && (
              <p role="alert" className="error">
                {t(
                  "언어를 저장하지 못했어요. 다시 선택해 주세요.",
                  "Не удалось сохранить язык. Выбери его ещё раз.",
                )}
              </p>
            )}
            {error && (
              <div role="alert" className="error">
                {t("동기화가 지연되고 있어요.", "Синхронизация задерживается.")}{" "}
                {translate(error)}{" "}
                <button onClick={() => void refresh().catch(() => {})}>
                  {label("다시 시도")}
                </button>
              </div>
            )}
            {tab === "home" ? (
              <Home welcome={welcome} />
            ) : tab === "calendar" ? (
              <Calendar key={initialDay ?? "resume"} initialDay={initialDay} />
            ) : tab === "date" ? (
              <Dates key={space.couple.id + uid} />
            ) : tab === "album" ? (
              <Album key={String(albumPlanId)} planId={albumPlanId} />
            ) : (
              <Together>
                {update.banner}
                {update.settings}
              </Together>
            )}
          </main>
          <nav className="tabs" aria-label={t("주요 메뉴", "Главное меню")}>
            {tabs.map((t) => (
              <button
                key={t.id}
                aria-current={t.id === tab ? "page" : undefined}
                onClick={() => go(t.id)}
              >
                <Icon name={t.icon} />
                <span>{label(t.label)}</span>
              </button>
            ))}
          </nav>
        </div>
        {panel?.type === "icons" && <AppIcons key={space.couple.id + uid} />}
        {panel?.type === "settings" && <Settings storage={panel.storage} />}
        {panel?.type === "edit" && (
          <PlanEditor key={panel.plan?.id ?? "new"} panel={panel} />
        )}
        {panel?.type === "detail" && (
          <PlanDetail
            key={panel.id}
            id={panel.id}
            saved={panel.saved}
            occurrence={panel.occurrence}
          />
        )}
        {panel?.type === "upload" && (
          <Upload
            plan={panel.plan}
            place={panel.place}
            onSaved={panel.onSaved}
          />
        )}
        {panel?.type === "media" && (
          <MediaDetail
            media={panel.media}
            ids={panel.ids}
            timelineOrder={panel.timelineOrder}
            returnPlanId={panel.returnPlanId}
          />
        )}
        {toast && !panel && (
          <div role="status" className="toast">
            {translate(toast)}
          </div>
        )}
      </RoomContext.Provider>
    </LanguageContext.Provider>
  );
}
