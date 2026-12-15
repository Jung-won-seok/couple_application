"use client";

import { useEffect, useRef, useState } from "react";
import { updateBlocked, versionReader } from "../lib/appUpdate";
import { Dialog, Icon } from "./ui";
import styles from "./Pwa.module.css";

const current = process.env.SAITNAL_COMPILED_BUILD;
const pendingKey = "saitnal-update-target";
const offline = "연결이 돌아오면 다시 확인할게요.";
const retry = "업데이트를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.";

async function readBuild(signal: AbortSignal) {
  const response = await fetch("/api/version", {
    cache: "no-store",
    credentials: "omit",
    signal,
  });
  if (!response.ok) throw Error();
  return (await response.json()).version;
}

export function useAppUpdate() {
  const [target, setTarget] = useState("");
  const [feedback, setFeedback] = useState("");
  const [checking, setChecking] = useState(false);
  const [notice, setNotice] = useState("");
  const deferred = useRef("");
  const manual = useRef<() => void>(() => {});
  const applying = useRef(false);
  const registration = useRef<ServiceWorkerRegistration | undefined>(undefined);

  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || !current) return;
    let live = true;
    const reader = versionReader(readBuild);
    let disconnected = !navigator.onLine;
    let busy = false;
    let retryTimer: number | undefined;
    let retried = false;

    try {
      const expected = sessionStorage.getItem(pendingKey);
      if (expected) {
        sessionStorage.removeItem(pendingKey);
        if (expected === current) setNotice("새 버전으로 업데이트했어요.");
        else {
          deferred.current = expected;
          setNotice(
            "새 버전을 아직 열지 못했어요. 우리 메뉴에서 다시 확인해 주세요.",
          );
        }
      }
    } catch {
      // Storage is optional. No automatic reload, even on an old response.
    }
    if ("serviceWorker" in navigator) {
      // The worker only serves an offline fallback. Activation never reloads
      // a client or invalidates an upload in another open window.
      void navigator.serviceWorker
        .register("/sw.js", { updateViaCache: "none" })
        .then((worker) => {
          if (live) registration.current = worker;
        })
        .catch(() => {});
    }

    async function check(explicit = false) {
      if (!live || busy || document.hidden) return;
      if (!navigator.onLine) {
        disconnected = true;
        if (explicit) setFeedback(offline);
        return;
      }
      const job = reader.check(explicit || disconnected);
      if (!job) return;
      busy = true;
      disconnected = false;
      if (explicit) setChecking(true);
      try {
        const next = await job;
        if (!live) return;
        window.clearTimeout(retryTimer);
        retried = false;
        const changed = next !== current;
        if (explicit) deferred.current = "";
        setTarget(changed && deferred.current !== next ? next : "");
        setFeedback(
          !changed ? "최신 버전이에요." : "새 버전을 사용할 수 있어요.",
        );
      } catch {
        if (!live) return;
        disconnected = !navigator.onLine;
        setFeedback(disconnected ? offline : retry);
        if (!retried && !disconnected) {
          retried = true;
          retryTimer = window.setTimeout(resume, 30_000);
        }
      } finally {
        busy = false;
        if (live) setChecking(false);
      }
    }
    const resume = () => void check();
    const disconnect = () => {
      disconnected = true;
      setFeedback(offline);
    };
    manual.current = () => void check(true);
    resume();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("pageshow", resume);
    window.addEventListener("focus", resume);
    window.addEventListener("online", resume);
    window.addEventListener("offline", disconnect);
    return () => {
      live = false;
      reader.abort();
      window.clearTimeout(retryTimer);
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", disconnect);
    };
  }, []);

  async function apply() {
    if (applying.current || !target) return;
    if (!navigator.onLine) return setNotice(offline);
    const finish = "작성이나 저장을 마친 뒤 다시 눌러 주세요.";
    if (updateBlocked()) return setNotice(finish);
    applying.current = true;
    setChecking(true);
    setNotice("");
    const start = location.href;
    let navigating = false;
    try {
      // Recheck before leaving this page. The app may already have been
      // rolled back, or the user may have begun editing while we waited.
      const latest = await versionReader(readBuild).check(true);
      if (!latest || latest === current) {
        setTarget("");
        setFeedback("최신 버전이에요.");
        return;
      }
      if (!navigator.onLine) return setNotice(offline);
      if (updateBlocked() || start !== location.href) return setNotice(finish);
      try {
        sessionStorage.setItem(pendingKey, latest);
      } catch {}
      void registration.current?.update().catch(() => {});
      location.reload();
      navigating = true;
    } catch {
      setNotice(navigator.onLine ? retry : offline);
    } finally {
      if (!navigating) {
        applying.current = false;
        setChecking(false);
      }
    }
  }

  const banner = (target || notice) && (
    <aside
      className={styles.banner}
      aria-label="사잇날 업데이트"
      aria-live="polite"
    >
      {target && <strong>새 버전이 준비됐어요</strong>}
      {notice && <span role="status">{notice}</span>}
      <div>
        {target && (
          <button disabled={checking} className="primary" onClick={apply}>
            지금 업데이트
          </button>
        )}
        <button
          className="link"
          disabled={checking}
          onClick={() => {
            deferred.current = target;
            setTarget("");
            setNotice("");
          }}
        >
          {target ? "나중에" : "확인"}
        </button>
      </div>
    </aside>
  );

  return {
    banner,
    settings: (
      <AppSettings
        checking={checking}
        feedback={feedback}
        check={() => manual.current()}
      />
    ),
  };
}

function AppSettings({
  checking,
  feedback,
  check,
}: {
  checking: boolean;
  feedback: string;
  check: () => void;
}) {
  const [standalone, setStandalone] = useState<boolean>();
  const [guide, showGuide] = useState(false);
  useEffect(() => {
    const mode = window.matchMedia("(display-mode: standalone)");
    function sync() {
      const ios = (navigator as Navigator & { standalone?: boolean })
        .standalone;
      setStandalone(mode.matches || ios === true);
    }
    sync();
    mode.addEventListener("change", sync);
    return () => mode.removeEventListener("change", sync);
  }, []);
  const development = process.env.NODE_ENV !== "production";
  return (
    <section aria-label="앱 설정" className={styles.settings}>
      {standalone === false && (
        <button onClick={() => showGuide(true)}>
          <Icon name="home" />
          <strong>홈 화면에 추가하는 방법</strong>
          <Icon name="right" size={17} />
        </button>
      )}
      <button
        onClick={check}
        disabled={checking || development}
        aria-label="업데이트 확인"
      >
        <Icon name="spark" />
        <span>
          <strong>업데이트 확인</strong>
          <small role="status">
            {development
              ? "운영 빌드에서 확인할 수 있어요."
              : checking
                ? "확인 중…"
                : feedback}
          </small>
        </span>
        <Icon name="right" size={17} />
      </button>
      {!standalone && guide && (
        <Dialog
          title="홈 화면에 추가하는 방법"
          onClose={() => showGuide(false)}
        >
          <div className={styles.guide}>
            <img src="/apple-touch-icon.png" width="68" height="68" alt="" />
            <strong>사잇날을 앱처럼 열어 보세요</strong>
            <p>두 사람의 아이폰에 각각 추가해 주세요.</p>
            <ol>
              <li>
                Safari에서 사잇날을 열고 <b>공유</b>를 눌러요.
              </li>
              <li>
                <b>홈 화면에 추가</b>를 선택해요.
                <small>
                  보이지 않으면 목록 맨 아래 ‘동작 편집’에서 추가해요.
                </small>
              </li>
              <li>
                <b>웹 앱으로 열기</b>가 보이면 켜 주세요.
              </li>
              <li>
                이름을 <b>사잇날</b>로 확인하고 <b>추가</b>를 눌러요.
              </li>
            </ol>
            <button className="primary" onClick={() => showGuide(false)}>
              확인했어요
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
