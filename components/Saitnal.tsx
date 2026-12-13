"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { check, configured, db, message, readSpace } from "../lib/db";
import { koreaDay } from "../lib/calendar";
import type { Space } from "../lib/model";
import { Gate, Connect, Settings, Invite } from "./Account";
import { Icon, Brand, type IconName } from "./ui";
import { RoomContext, type Tab, type Panel } from "./room";
import { Home, Calendar, Dates } from "./Views";
import { PlanEditor, PlanDetail } from "./Plans";
import { Album, Upload, MediaDetail } from "./Album";
import { Together } from "./Together";
const tabs: { id: Tab; label: string; icon: IconName }[] = [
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
    [panel, open] = useState<Panel | null>(null),
    [error, setError] = useState(""),
    [toast, notify] = useState(""),
    [invite, setInvite] = useState(""),
    [today, setToday] = useState(koreaDay);
  const generation = useRef(0),
    user = useRef<string | null>(null);
  const loaded = useRef<Space | null | undefined>(undefined),
    running = useRef<Promise<void> | null>(null),
    queued = useRef(false);
  useEffect(() => {
    const incoming = new URLSearchParams(location.search).get("invite");
    if (incoming && /^[a-f\d]{32}$/i.test(incoming))
      sessionStorage.setItem("saitnal-invite", incoming);
    setInvite(sessionStorage.getItem("saitnal-invite") || "");
    const tabChanged = () => {
      setTab(currentTab());
      open(null);
    };
    tabChanged();
    window.addEventListener("hashchange", tabChanged);
    if ("serviceWorker" in navigator && process.env.NODE_ENV === "production")
      void navigator.serviceWorker.register("/sw.js").catch(() => {});
    const sub = configured
      ? db().auth.onAuthStateChange((_event, session) => {
          const next = session?.user.id ?? null;
          if (user.current !== next) {
            generation.current++;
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
          const data = await readSpace(uid);
          if (seq !== generation.current || user.current !== uid) return;
          loaded.current = data;
          setSpace(data);
          setError("");
          setToday(koreaDay());
          if (data) {
            sessionStorage.removeItem("saitnal-invite");
            if (new URLSearchParams(location.search).has("invite"))
              history.replaceState(null, "", location.pathname + location.hash);
          }
        } while (queued.current);
      } catch (e) {
        if (seq === generation.current && user.current === uid)
          setError(message(e));
        throw e;
      }
    })();
    const job = work.finally(() => {
      if (seq === generation.current) running.current = null;
    });
    running.current = job;
    return job;
  }, [uid]);
  useEffect(() => {
    if (!uid) return;
    let active = true;
    const sync = () => {
      if (active && !document.hidden) void refresh().catch(() => {});
    };
    sync();
    async function poll() {
      if (!active || document.hidden || running.current) return;
      try {
        const v = check(
          await db().from("couples").select("id,revision").maybeSingle(),
        );
        if (!active || uid !== user.current) return;
        setToday(koreaDay());
        if (
          loaded.current === undefined ||
          v?.id !== loaded.current?.couple.id ||
          v?.revision !== loaded.current?.couple.revision
        )
          await refresh();
        else setError("");
      } catch (e) {
        if (active) setError(message(e));
      }
    }
    const timer = setInterval(() => void poll(), 12000);
    window.addEventListener("focus", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener("focus", sync);
      document.removeEventListener("visibilitychange", sync);
    };
  }, [uid, refresh]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => notify(""), 3300);
    return () => clearTimeout(t);
  }, [toast]);
  function go(t: Tab) {
    open(null);
    setTab(t);
    if (location.hash !== "#" + t) location.hash = t;
    window.scrollTo({ top: 0 });
  }
  if (uid === null) return <Gate invite={invite} />;
  if (uid === undefined || space === undefined)
    return (
      <main className="loading-screen">
        <Brand />
        <p role="status">{error || "둘의 공간을 열고 있어요…"}</p>
        {error && (
          <button
            className="secondary"
            onClick={() => void refresh().catch(() => {})}
          >
            다시 불러오기
          </button>
        )}
      </main>
    );
  if (!space) return <Connect invite={invite} refresh={refresh} />;
  return (
    <RoomContext.Provider
      value={{ space, uid, today, refresh, open, go, notify }}
    >
      <div className="shell">
        <header className="app-head">
          <button onClick={() => go("home")} aria-label="사잇날 홈">
            <Brand />
          </button>
          <button
            className="account-button"
            onClick={() => open({ type: "settings" })}
          >
            <Icon name="us" size={17} />
            {space.members.map((m) => m.nickname).join(" · ")}
          </button>
        </header>
        <main className="app-main" id="main">
          {error && (
            <div role="alert" className="error">
              동기화가 지연되고 있어요. {error}{" "}
              <button onClick={() => void refresh().catch(() => {})}>
                다시 시도
              </button>
            </div>
          )}
          {tab === "home" ? (
            <Home />
          ) : tab === "calendar" ? (
            <Calendar />
          ) : tab === "date" ? (
            <Dates />
          ) : tab === "album" ? (
            <Album />
          ) : (
            <Together />
          )}
        </main>
        <nav className="tabs" aria-label="주요 메뉴">
          {tabs.map((t) => (
            <button
              key={t.id}
              aria-current={t.id === tab ? "page" : undefined}
              onClick={() => go(t.id)}
            >
              <Icon name={t.icon} />
              <span>{t.label}</span>
            </button>
          ))}
        </nav>
      </div>
      {panel?.type === "settings" && <Settings />}
      {panel?.type === "invite" && <Invite />}
      {panel?.type === "edit" && (
        <PlanEditor key={panel.plan?.id ?? "new"} panel={panel} />
      )}
      {panel?.type === "detail" && <PlanDetail id={panel.id} />}
      {panel?.type === "upload" && <Upload plan={panel.plan} />}
      {panel?.type === "media" && <MediaDetail media={panel.media} />}
      {toast && (
        <div role="status" className="toast">
          {toast}
        </div>
      )}
    </RoomContext.Provider>
  );
}
