"use client";
import {
  createContext,
  useContext,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { db } from "../lib/db";
import { pretty } from "../lib/calendar";
import {
  categoryLabelFor,
  deviceLocale,
  labelFor,
  personalLocale,
  type Language,
  type Label,
} from "../lib/language";
import { translateMessage } from "../lib/messages";
import type { Category, Member } from "../lib/model";

const preference = "saitnal:language";
function formatters(lang: Language) {
  return {
    lang,
    locale: lang === "ru" ? "ru-RU" : "ko-KR",
    t: (ko: string, ru: string) => (lang === "ru" ? ru : ko),
    translate: (text: string) => translateMessage(text, lang),
    label: (key: Label) => labelFor(lang, key),
    categoryLabel: (key: Category | "전체") => categoryLabelFor(lang, key),
    date: (day: string, year = false) => pretty(day, year, lang),
  };
}
export const LanguageContext = createContext({
  ...formatters("ko"),
  busy: false,
  failed: false,
  choose: async (_language: Language) => {},
});
export const useLocale = () => useContext(LanguageContext);

export function useLanguage(
  member: Member | undefined,
  refresh: () => Promise<void>,
) {
  const [device, setDevice] = useState<Language>("ko");
  const [pending, setPending] = useState<{ uid: string; lang: Language }>();
  const [failedFor, setFailed] = useState<string>();
  const inFlight = useRef(false);
  useLayoutEffect(() => {
    let saved = null;
    try {
      saved = localStorage.getItem(preference);
    } catch {}
    setDevice(deviceLocale(saved, navigator.language));
  }, []);
  const uid = member?.user_id;
  const busy = !!pending && pending.uid === uid;
  const lang = busy ? pending.lang : member ? personalLocale(member) : device;
  const failed = !!uid && uid === failedFor;
  useLayoutEffect(() => {
    document.documentElement.lang = lang;
    document.title =
      lang === "ru" ? "사잇날 · Наши дни" : "사잇날 · 둘이 모은 날들";
    document
      .querySelector('meta[name="description"]')
      ?.setAttribute(
        "content",
        lang === "ru"
          ? "Наши планы, свидания и общий альбом"
          : "둘이 계획하고 함께 기록하는 데이트 앨범",
      );
  }, [lang]);
  useLayoutEffect(() => {
    if (!member || busy) return;
    setDevice(lang);
    try {
      localStorage.setItem(preference, lang);
    } catch {}
  }, [lang, member, busy]);
  useLayoutEffect(() => {
    setFailed(undefined);
  }, [uid]);
  return useMemo(
    () => ({
      ...formatters(lang),
      busy,
      failed,
      async choose(next: Language) {
        if (!uid) {
          setDevice(next);
          try {
            localStorage.setItem(preference, next);
          } catch {}
          return;
        }
        if (inFlight.current || next === lang) return;
        inFlight.current = true;
        setFailed(undefined);
        setPending({ uid, lang: next });
        try {
          const result = await db()
            .from("members")
            .update({ locale: next })
            .eq("user_id", uid)
            .select("locale")
            .single();
          if (result.error || result.data?.locale !== next) throw Error();
          await refresh();
        } catch {
          setFailed(uid);
        } finally {
          inFlight.current = false;
          setPending(undefined);
        }
      },
    }),
    [lang, uid, refresh, busy, failed],
  );
}

export function LanguageSwitch({ compact = false }: { compact?: boolean }) {
  const { lang, choose, busy, t, failed } = useLocale();
  return (
    <div className={compact ? "language-compact" : "language-options"}>
      {compact ? (
        <button
          type="button"
          disabled={busy}
          className="language-toggle"
          aria-label={t("러시아어로 전환", "Перейти на корейский")}
          onClick={() => void choose(lang === "ko" ? "ru" : "ko")}
        >
          {t("RU", "한국어")}
        </button>
      ) : (
        <div className="seg" role="group" aria-label={t("언어", "Язык")}>
          {(["ko", "ru"] as const).map((code) => (
            <button
              type="button"
              lang={code}
              key={code}
              aria-pressed={code === lang}
              disabled={busy}
              onClick={() => void choose(code)}
            >
              {code === "ko" ? "한국어" : "Русский"}
            </button>
          ))}
        </div>
      )}
      {failed && !compact && (
        <small role="alert" className="error">
          {t(
            "언어를 저장하지 못했어요. 다시 선택해 주세요.",
            "Не удалось сохранить язык. Выбери его ещё раз.",
          )}
        </small>
      )}
    </div>
  );
}
