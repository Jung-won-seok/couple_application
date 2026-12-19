"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { db, check } from "../lib/db";
import type { Answer } from "../lib/model";
import {
  answerText,
  candidates,
  draw,
  matches,
  quiz,
  quizPrefsKey,
  readPrefs,
  resetFilters,
  snoozeMs,
  type QuizFilter,
  type QuizPrefs,
  playQueue,
  quizHistory,
  sameChoice,
  predictionHit,
  questionOfDay,
  quizRounds,
  quizSubmission,
  resumeQuiz,
  type QuizDraft,
  type QuizMode,
  type QuizRound,
} from "../lib/quiz";
import { koreaDay } from "../lib/calendar";
import { topics, moods, privateIds } from "../lib/quizTopics";
import { useQuizAccess } from "./useQuizAccess";
import { useLocale } from "./Language";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import { useQuizMarks } from "./useQuizMarks";
import styles from "./Games.module.css";

const modes = {
  who: { ko: "우리 중에 누가 더?", ru: "Кто из нас?" },
  balance: { ko: "상상 밸런스", ru: "Что выберешь?" },
  guess: { ko: "내 마음 맞혀 봐", ru: "Угадай мой выбор" },
  talk: { ko: "한 줄 토크", ru: "Ответ в одну строку" },
};
const statuses = {
  open: { ko: "아직 안 푼 문제", ru: "Без моего ответа" },
  waiting: { ko: "답변 기다리는 중", ru: "Жду ответа" },
  together: { ko: "함께 답한 기록", ru: "Наши ответы" },
};
type Mode = QuizMode | "all";
type Tab = QuizRound["status"];
type Status = Tab | "all";
const sections = {
  open: { ko: "게임하기", ru: "Играть" },
  waiting: { ko: "기다리는 중", ru: "Жду ответа" },
  together: { ko: "함께한 기록", ru: "История" },
};

export function Games({ initial }: { initial?: string }) {
  const { space, uid } = useRoom();
  return <QuizPanel initial={initial} key={uid + ":" + space.couple.id} />;
}

function QuizPanel({ initial }: { initial?: string }) {
  const { space, uid, refresh, quizSession } = useRoom();
  const { lang, t, locale } = useLocale();
  const partner = space.members.find((m) => m.user_id !== uid)!;

  const [session] = useState(() =>
    resumeQuiz(quizSession?.current, uid, space.couple.id),
  );
  const [filters, filter] = useState<QuizFilter>(resetFilters);
  const [browser, browse] = useState(false);
  const [tab, setTab] = useState<Tab>("open");
  const [detail, inspect] = useState<string>();
  const [search, searchFor] = useState("");
  const [limit, show] = useState(30);
  const [historyMode, historyFilter] = useState<Mode>("all");
  const [historyTopic, historyCategory] = useState("");
  const key = quizPrefsKey(space.couple.id, uid);
  const [prefs, remember] = useState(() => readPrefs(key));
  const [now, clock] = useState(Date.now);

  const daily = questionOfDay(koreaDay(new Date(now)));
  const [drafts, setDrafts] = useState<Record<string, QuizDraft>>(
    session?.drafts ?? {},
  );
  const [confirmed, setConfirmed] = useState<Answer[]>([]);
  const gate = useQuizAccess(uid, space.couple.revision);
  const vault = filters.category === "intimate" && !!gate.packet.cards;
  const pocket = vault ? gate.packet : undefined;
  const cards = [...quiz, ...(pocket?.cards ?? [])];
  const rounds = quizRounds(
    [...confirmed, ...space.answers, ...(pocket?.answers ?? [])],
    uid,
    partner.user_id,
    cards,
  );
  const shared = [...(space.invites ?? []), ...(pocket?.invites ?? [])];
  const invites = shared
    .filter((i) => i.author_id === partner.user_id)
    .map((i) => i.question);
  const savedDrafts = Object.fromEntries(
    Object.entries(pocket?.drafts ?? {}).map(([id, body]) => [id, { body }]),
  );
  const allDrafts: Record<string, QuizDraft> = {
    ...gate.restored,
    ...savedDrafts,
    ...drafts,
  };
  const eligible = candidates(rounds, filters, prefs, now);
  const queue = playQueue(eligible, daily, invites, allDrafts, []);
  const [pinned, select] = useState<string | undefined>(
    () =>
      queue.find((q) => q.id === initial)?.id ??
      queue.find((q) => q.id === session?.pinned && allDrafts[q.id]?.body)?.id,
  );
  const pinnedCard = rounds.find(
    (r) => r.id === pinned && matches(r, filters, prefs),
  );
  // Keep the fallback stable while editing. Reloads without an invitation,
  // draft or daily question still get a weighted draw instead of the first ID.
  const [ticket] = useState(() => Math.random());
  const suggested = queue[0];
  const priority =
    suggested &&
    (invites.includes(suggested.id) ||
      allDrafts[suggested.id]?.body ||
      suggested.id === daily);
  const q =
    pinnedCard ??
    (priority
      ? suggested
      : draw(
          queue,
          prefs.recent.flatMap((id) => cards.filter((c) => c.id === id)),
          now,
          () => ticket,
        )) ??
    rounds[0];
  const active = !!pinnedCard || queue.length > 0;
  const visibleInvites = queue.filter((item) => invites.includes(item.id));
  const nextPool = queue.filter((x) => x.id !== q.id);
  const next = nextPool[0];
  const activeDetail = rounds.find((item) => item.id === detail && item.mine);
  const { marks, sent } = useQuizMarks(
    "saitnal:games:" + space.couple.id + ":" + uid,
    rounds,
    activeDetail?.id ??
      (tab === "open" && active && !browser ? q.id : undefined),
  );
  const waiting = quizHistory(rounds, "waiting", marks);
  const together = quizHistory(rounds, "together", marks);
  const lists = { open: queue, waiting, together };
  const history = lists[tab].filter(
    (r) =>
      (historyMode === "all" || r.mode === historyMode) &&
      (!historyTopic || historyTopic === r.category) &&
      [
        r.question.ko,
        r.question.ru,
        ...[r.mine, r.other].flatMap((a) =>
          a ? [answerText(r, a.body, "ko"), answerText(r, a.body, "ru")] : [],
        ),
      ].some((s) => s.toLowerCase().includes(search.trim().toLowerCase())),
  );
  const unread = together.filter((item) => !marks[item.id]?.seen).length;
  const idx = lang === "ko" ? 0 : 1;
  const topic = (key: string) => topics[key]?.[idx] ?? key;
  const currentStar = prefs.stars.includes(q.id);
  const knownTopics = [...new Set([...prefs.topics, ...Object.keys(topics)])];
  const modeKeys = Object.keys(modes) as QuizMode[];
  const dayCard = rounds.find((x) => x.id === daily)!;
  // Once editing starts, refreshes must not replace the question under a finger.
  const [storageError, setStorageError] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem(key, JSON.stringify(prefs));
      setStorageError(false);
    } catch {
      setStorageError(true);
    }
  }, [key, prefs]);
  useEffect(() => {
    const update = () => clock(Date.now());
    const timer = setInterval(update, 30000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, []);
  useLayoutEffect(() => {
    if (vault) return;
    const safe = (id: string) => !privateIds.includes(id);
    setDrafts((prev) =>
      Object.fromEntries(Object.entries(prev).filter(([id]) => safe(id))),
    );
    setConfirmed((prev) => prev.filter((a) => safe(a.question)));
    if (pinned && !safe(pinned)) select(undefined);
    if (detail && !safe(detail)) inspect(undefined);
    if (filters.category === "intimate") {
      filter(resetFilters);
      historyCategory("");
      searchFor("");
      browse(false);
    }
  }, [vault, filters.category, pinned, detail]);
  function savePrefs(changes: Partial<QuizPrefs>) {
    remember((old) => ({ ...old, ...changes }));
  }
  function star(id: string) {
    savePrefs({
      stars: prefs.stars.includes(id)
        ? prefs.stars.filter((x) => x !== id)
        : [id, ...prefs.stars],
    });
  }
  async function enterVault() {
    if (await gate.load("open")) {
      filter({ ...resetFilters, category: "intimate", level: 4 });
      select(undefined);
      inspect(undefined);
      browse(false);
      setTab("open");
    }
  }
  function apply(change: Partial<QuizFilter>, random = false) {
    if (change.category === "intimate") {
      void enterVault();
      return;
    }
    const f = { ...filters, ...change };
    if (f.category !== "intimate" && f.level === 4) f.level = 0;
    if (f.category !== "intimate" && vault) gate.lock();
    if (change.category && change.category !== "intimate")
      savePrefs({
        topics: [
          change.category,
          ...prefs.topics.filter((k) => k !== change.category),
        ].slice(0, 3),
      });
    filter(f);
    const pool = candidates(rounds, f, prefs, Date.now());
    const priority = playQueue(pool, daily, invites, allDrafts, []).find(
      (r) =>
        invites.includes(r.id) || !!allDrafts[r.id]?.body || r.id === daily,
    );
    const item = random ? pick(pool) : (priority ?? pick(pool));
    if (item && active && item.id !== q.id)
      savePrefs({
        recent: [q.id, ...prefs.recent.filter((id) => id !== q.id)].slice(0, 5),
      });
    select(item?.id);
    setTab("open");
    browse(false);
    inspect(undefined);
    if (item)
      requestAnimationFrame(() =>
        heading.current?.scrollIntoView({ block: "start" }),
      );
  }
  function pick(items: QuizRound[]) {
    const recent = [
      q,
      ...prefs.recent.flatMap((id) => cards.filter((c) => c.id === id)),
    ];
    return draw(
      items.length > 1 ? items.filter((r) => r.id !== q.id) : items,
      recent.slice(0, 5),
      Date.now(),
    );
  }
  function choose(id: string) {
    const item = rounds.find((r) => r.id === id);
    if (!item) return;
    browse(false);
    if (item.mine) {
      inspect(id);
      return;
    }
    if (!matches(item, { ...filters, mode: "all" }, prefs)) {
      if (item.level > 2) return;
      filter(resetFilters);
      if (vault) gate.lock();
    }
    select(id);
    setTab("open");
    setFailed("");
    inspect(undefined);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "nearest" });
    });
  }
  function switchTab(target: Tab) {
    if (target === "open" && q.mine) select(undefined);
    setTab(target);
    show(30);
    searchFor("");
    historyFilter("all");
    historyCategory("");
  }
  function advance() {
    const recent = [q.id, ...prefs.recent.filter((id) => id !== q.id)].slice(
      0,
      5,
    );
    const snoozed = { ...prefs.snoozed };
    if (!q.mine) snoozed[q.id] = Date.now() + snoozeMs;
    savePrefs({ recent, snoozed });
    const item =
      nextPool.find(
        (r) =>
          invites.includes(r.id) || !!allDrafts[r.id]?.body || r.id === daily,
      ) ?? pick(nextPool);
    if (item) choose(item.id);
    else select(undefined);
  }

  const date = (n: number) =>
    new Date(n).toLocaleDateString(locale, {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  function stamp(item: QuizRound) {
    const mark = marks[item.id];
    if (item.other && mark?.arrived)
      return t("결과 수신 · ", "Получено · ") + date(mark.arrived);
    if (mark?.sent) return t("내 답변 · ", "Мой ответ · ") + date(mark.sent);
    return "";
  }
  useLayoutEffect(() => {
    if (quizSession)
      quizSession.current = {
        uid,
        couple: space.couple.id,
        drafts: Object.fromEntries(
          Object.entries(drafts).filter(([id]) => !privateIds.includes(id)),
        ),
        mode: filters.mode,
        pinned: q.mine || vault ? undefined : pinned,
      };
  }, [
    quizSession,
    uid,
    space.couple.id,
    drafts,
    filters.mode,
    pinned,
    q.mine,
    vault,
  ]);
  const draft = allDrafts[q.id] ?? { body: "" };
  const { busy, error, run } = useAction();
  const heading = useRef<HTMLHeadingElement>(null);
  const resultButton = useRef<HTMLButtonElement>(null);
  // Keep the next step above the bottom navigation after the keyboard closes.
  useLayoutEffect(() => {
    if (!active || !q.mine || tab !== "open" || busy || detail || browser)
      return;
    const frame = requestAnimationFrame(() => {
      const button = resultButton.current;
      if (!button || !heading.current) return;
      const bottom =
        document.querySelector("nav.tabs")?.getBoundingClientRect().top ??
        innerHeight;
      const overflow = button.getBoundingClientRect().bottom - bottom + 12;
      const available = heading.current.getBoundingClientRect().top - 12;
      if (overflow > 0 && available > 0)
        window.scrollBy(0, Math.min(overflow, available));
    });
    return () => cancelAnimationFrame(frame);
  }, [q.mine, q.other, busy, tab, detail, browser]);
  const [failed, setFailed] = useState("");

  const [status, notify] = useState("");
  useLayoutEffect(() => notify(""), [lang, q.id]);
  const invitation = shared.find((x) => x.question === q.id);
  const invite = useAction();
  function share() {
    void invite.run(async () => {
      const table = db().from("quiz_invites");
      if (invitation) check(await table.delete().eq("id", invitation.id));
      else
        check(
          await table.insert({ couple_id: space.couple.id, question: q.id }),
        );
      await refresh();
      if (q.level === 4) await gate.sync();
    });
  }
  function edit(change: Partial<QuizDraft>) {
    select(q.id);
    if (
      q.mode === "talk" &&
      change.body != null &&
      Array.from(change.body).length <= 240
    )
      gate.save(q.id, change.body);
    setDrafts((all) => ({ ...all, [q.id]: { ...draft, ...change } }));
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || q.mine) return;
    if (q.mode === "guess" && !draft.predicting) {
      if (draft.body) {
        edit({ predicting: true });
        heading.current?.focus();
      }
      return;
    }
    const values = quizSubmission(q, draft);
    if (!values) return;
    setFailed(q.id);
    void run(async () => {
      const result = await db()
        .from("answers")
        .insert({ couple_id: space.couple.id, ...values })
        .select("id,question,author_id,body,prediction")
        .single();
      // A second tab or a lost response may have committed the original.
      // Read back the immutable value instead of replacing it with the draft.
      const duplicate = result.error?.code === "23505";
      const saved = duplicate
        ? await db()
            .from("answers")
            .select("id,question,author_id,body,prediction")
            .eq("couple_id", space.couple.id)
            .eq("question", q.id)
            .eq("author_id", uid)
            .single()
        : result;
      if (saved.error || saved.data?.author_id !== uid) throw new Error("quiz");
      if (!duplicate) sent(q.id);
      select(q.id);
      if (q.level !== 4) setConfirmed((all) => [...all, saved.data]);
      setDrafts((all) => {
        const copy = { ...all };
        delete copy[q.id];
        return copy;
      });
      notify(
        duplicate
          ? t(
              "이미 확정한 답변을 불러왔어요.",
              "Показываю уже сохранённый ответ.",
            )
          : t("내 답변을 저장했어요.", "Твой ответ сохранён."),
      );
      await refresh();
      if (q.level === 4) await gate.sync();
    });
  }

  return (
    <div className={"stack " + styles.game}>
      <div
        className={styles.tabs}
        role="group"
        aria-label={t("게임 진행", "Игра и ответы")}
      >
        {(["open", "waiting", "together"] as const).map((key) => (
          <button
            key={key}
            type="button"
            disabled={busy}
            aria-pressed={tab === key}
            onClick={() => switchTab(key)}
          >
            <b>
              {lists[key].length}
              {key === "together" && unread > 0 && (
                <i aria-label={t("새 결과", "Новые ответы")} />
              )}
            </b>
            <span>{sections[key][lang]}</span>
          </button>
        ))}
      </div>
      {tab === "open" && (
        <>
          {visibleInvites.length > 0 && (
            <div className={styles.inbox}>
              <strong>{t("함께 풀자고 보낸 질문", "Приглашения")}</strong>
              {visibleInvites.map((r) => (
                <button
                  className="link"
                  key={r.id}
                  disabled={busy}
                  onClick={() => choose(r.id)}
                >
                  {r.question[lang]}
                </button>
              ))}
            </div>
          )}
          <div className={styles.launch}>
            <button
              type="button"
              disabled={busy}
              className={styles.today}
              onClick={() => {
                if (!dayCard.mine) {
                  if (vault) gate.lock();
                  filter(resetFilters);
                }
                choose(daily);
              }}
            >
              <small>🐶　{t("오늘의 질문", "Вопрос дня")}　🐰</small>
              {prefs.snoozed[daily] > now
                ? t("직접 다시 열기", "Открыть вручную")
                : dayCard.question[lang]}
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={() => apply(resetFilters, true)}
            >
              {t("🎲 바로 랜덤", "🎲 Случайный")}
            </button>
          </div>
          <div className={styles.modes}>
            {modeKeys.map((k) => (
              <button
                key={k}
                disabled={busy || (vault && k === "who")}
                aria-pressed={filters.mode === k}
                onClick={() =>
                  apply(vault ? { mode: k } : { ...resetFilters, mode: k })
                }
              >
                {modes[k][lang]}
              </button>
            ))}
          </div>
          <div className={styles.selects}>
            <select
              disabled={busy}
              value={filters.category}
              aria-label={t("질문 주제", "Тема")}
              onChange={(e) => apply({ category: e.target.value })}
            >
              <option value="">{t("모든 주제", "Все темы")}</option>
              {knownTopics.map((k) => (
                <option
                  key={k}
                  value={k}
                  disabled={
                    k === "intimate"
                      ? !gate.packet.ready
                      : !quiz.some(
                          (x) =>
                            x.category === k &&
                            (filters.mode === "all" || x.mode === filters.mode),
                        )
                  }
                >
                  {k === "intimate"
                    ? "🔐 "
                    : prefs.topics.includes(k)
                      ? "↺ "
                      : ""}
                  {topic(k)}
                </option>
              ))}
            </select>
            <button
              className="link"
              disabled={busy}
              onClick={() => browse(true)}
            >
              {t("질문 목록", "Все вопросы")}
            </button>
          </div>
          <details className={styles.options}>
            <summary>
              {t(
                "분위기 · 단계 · 즐겨찾기",
                "Настроение · Уровень · Избранное",
              )}
            </summary>
            <div className={styles.selects}>
              <select
                aria-label={t("분위기", "Настроение")}
                disabled={busy}
                value={filters.tag}
                onChange={(e) => apply({ tag: e.target.value })}
              >
                <option value="">{t("모든 분위기", "Все настроения")}</option>
                {Object.keys(moods).map((k) => (
                  <option key={k} value={k}>
                    {moods[k][idx]}
                  </option>
                ))}
              </select>
              <select
                disabled={busy || vault}
                aria-label={t("질문 단계", "Уровень")}
                value={filters.level}
                onChange={(e) => apply({ level: Number(e.target.value) })}
              >
                <option value={0}>L1 + L2</option>
                <option value={1}>{t("L1 가볍게", "L1 Легко")}</option>
                <option value={2}>{t("L2 취향", "L2 Вкусы")}</option>
                <option value={3}>{t("L3 깊은 대화", "L3 По душам")}</option>
                {vault && <option value={4}>L4</option>}
              </select>
            </div>
            <div className={styles.row}>
              <button
                className="link"
                disabled={busy}
                aria-pressed={filters.starred}
                onClick={() => apply({ starred: !filters.starred })}
              >
                {filters.starred ? "★ " : "☆ "}
                {t("즐겨찾기만", "Только избранное")}
              </button>
              <button
                className="link"
                disabled={busy}
                onClick={() => apply(resetFilters)}
              >
                {t("필터 초기화", "Сбросить")}
              </button>
            </div>
          </details>
        </>
      )}
      <details className={styles.options} open={vault || undefined}>
        <summary>{t("🔐 둘만의 질문 · L4", "🔐 Личные вопросы · L4")}</summary>
        <p>
          {t(
            "둘 다 동의하고 직접 열 때만 보여요. 언제든 건너뛰거나 동의를 철회할 수 있어요. 철회하면 둘 다 이전 기록도 볼 수 없고 답은 보관돼요.",
            "Только по взаимному согласию и отдельному выбору. Можно пропустить или отозвать согласие. Тогда история скроется для обоих, ответы сохранятся.",
          )}
        </p>
        <div className={styles.row}>
          <button
            className="secondary"
            disabled={busy || gate.busy}
            onClick={() =>
              void gate.load(gate.packet.mine ? "withdraw" : "allow")
            }
          >
            {gate.packet.mine
              ? t("내 동의 철회", "Отозвать согласие")
              : t("내가 동의하기", "Даю согласие")}
          </button>
          {gate.packet.ready && !vault && (
            <button
              className="primary"
              disabled={busy || gate.busy}
              onClick={() => void enterVault()}
            >
              {t("L4 주제 열기", "Открыть L4")}
            </button>
          )}
          {vault && (
            <button className="link" onClick={() => apply(resetFilters)}>
              {t("닫기", "Закрыть")}
            </button>
          )}
        </div>
        {gate.packet.mine && !gate.packet.ready && (
          <small>
            {t(
              "둘 다 동의하면 열 수 있어요.",
              "Откроется при обоюдном согласии.",
            )}
          </small>
        )}
      </details>
      {gate.error && (
        <div role="alert">
          {t(
            "동의 상태를 확인할 수 없어 잠갔어요.",
            "Доступ закрыт. Не удалось проверить согласие.",
          )}{" "}
          <button className="link" onClick={() => void gate.load("resume")}>
            {t("다시 확인", "Проверить")}
          </button>
        </div>
      )}
      {(storageError || gate.draftError) && (
        <small role="alert">
          {t(
            "일부 설정 또는 초안을 저장하지 못했어요.",
            "Не удалось сохранить настройки или черновик.",
          )}
        </small>
      )}

      {tab !== "open" ? (
        <>
          <div className={styles.row}>
            <strong>
              {tab === "waiting"
                ? t(
                    partner.nickname + "의 답변을 기다려요",
                    "Жду ответа · " + partner.nickname,
                  )
                : t(
                    "함께 답한 질문 " + together.length + "개",
                    "Наши ответы · " + together.length,
                  )}
            </strong>
            <button className="link" onClick={() => switchTab("open")}>
              {t("게임하기", "Играть")}
            </button>
          </div>
          {tab === "together" && together.length > 0 && (
            <small>
              {t(
                "이 기기에서 결과를 처음 받은 순서예요. NEW는 아직 열지 않은 기록이에요.",
                "Сначала последние полученные на этом устройстве. NEW — ещё не открытые ответы.",
              )}
            </small>
          )}
          {!lists[tab].length && (
            <div className={styles.empty}>
              <p>
                {tab === "waiting"
                  ? t("기다리는 질문이 없어요.", "Все ответы уже получены.")
                  : t(
                      "둘 다 답한 질문이 여기에 모여요.",
                      "Здесь появятся вопросы, на которые вы оба ответили.",
                    )}
              </p>
              <button className="primary" onClick={() => switchTab("open")}>
                {t("게임하러 가기", "К игре")}
              </button>
            </div>
          )}
          {tab === "together" && (
            <div className="stack">
              <input
                type="search"
                aria-label={t("기록 검색", "Поиск в истории")}
                placeholder={t("질문 또는 답변 검색", "Вопрос или ответ")}
                value={search}
                onChange={(e) => {
                  searchFor(e.target.value);
                  show(30);
                }}
              />
              <div className={styles.selects}>
                <select
                  aria-label={t("게임 방식", "Режим")}
                  value={historyMode}
                  onChange={(e) => {
                    historyFilter(e.target.value as Mode);
                    show(30);
                  }}
                >
                  <option value="all">{t("모든 게임", "Все игры")}</option>
                  {modeKeys.map((k) => (
                    <option key={k} value={k}>
                      {modes[k][lang]}
                    </option>
                  ))}
                </select>
                <select
                  aria-label={t("기록 주제", "Тема истории")}
                  value={historyTopic}
                  onChange={(e) => {
                    historyCategory(e.target.value);
                    show(30);
                  }}
                >
                  <option value="">{t("모든 주제", "Все темы")}</option>
                  {knownTopics
                    .filter((k) => k !== "intimate" || vault)
                    .map((k) => (
                      <option key={k} value={k}>
                        {topic(k)}
                      </option>
                    ))}
                </select>
              </div>
              {!history.length && together.length > 0 && (
                <button className="link" onClick={() => switchTab("together")}>
                  {t("결과 없음 · 필터 지우기", "Ничего не найдено · Сбросить")}
                </button>
              )}
            </div>
          )}
          {history.slice(0, limit).map((item) => (
            <button
              className={styles.item}
              key={item.id}
              onClick={() => inspect(item.id)}
            >
              <div className={styles.row}>
                <span className="mini-pill">{modes[item.mode][lang]}</span>
                {item.other && !marks[item.id]?.seen && (
                  <b className={styles.new}>NEW</b>
                )}
                {stamp(item) && <small>{stamp(item)}</small>}
              </div>
              <strong>{item.question[lang]}</strong>
              {item.other && <Verdict q={item} compact />}
            </button>
          ))}
          {limit < history.length && (
            <button className="secondary" onClick={() => show(limit + 30)}>
              {t("더 보기", "Ещё")}
            </button>
          )}
        </>
      ) : !active ? (
        <div className={styles.empty}>
          <h2>
            {t(
              "지금 이 조건으로 풀 질문이 없어요.",
              "По этим условиям вопросов пока нет.",
            )}
          </h2>
          <button className="secondary" onClick={() => apply(resetFilters)}>
            {t("전체에서 다음 질문", "Выбрать из всех")}
          </button>
          <button className="link" onClick={() => setTab("together")}>
            {t("함께한 기록 보기", "Посмотреть историю")}
          </button>
        </div>
      ) : (
        <article
          key={q.id}
          className={"question-card " + styles.card}
          aria-busy={busy}
        >
          {invites.includes(q.id) && !q.mine && (
            <div className={styles.invited}>
              {t(
                partner.nickname + "의 초대가 왔어요",
                "Приглашение от " + partner.nickname,
              )}
            </div>
          )}
          <div className={styles.row}>
            <span className="mini-pill">
              {q.id === daily ? t("오늘의 질문 · ", "Вопрос дня · ") : ""}
              {modes[q.mode][lang]}
            </span>
            <small>
              {topic(q.category)} · L{q.level} · #
              {String(rounds.indexOf(q) + 1).padStart(2, "0")}
            </small>
            <button
              className="link"
              aria-label={t("즐겨찾기", "В избранное")}
              aria-pressed={currentStar}
              onClick={() => star(q.id)}
            >
              {currentStar ? "★" : "☆"}
            </button>
          </div>
          <h2 tabIndex={-1} ref={heading} id="quiz-question">
            {q.question[lang]}
          </h2>
          {q.mine ? (
            <>
              {status && <small role="status">{status}</small>}
              <Results q={q} partner={partner.nickname} />
              {!next && (
                <p>
                  {t(
                    "이 조건의 마지막 질문이에요.",
                    "Последний вопрос по этим условиям.",
                  )}
                </p>
              )}
              <button
                type="button"
                ref={resultButton}
                className="primary wide"
                disabled={busy}
                onClick={() => (next ? advance() : apply(resetFilters))}
              >
                {next
                  ? t("다음 질문", "Следующий вопрос")
                  : t("전체에서 다음 질문", "Выбрать из всех")}{" "}
                <Icon name="arrow" size={16} />
              </button>
            </>
          ) : (
            <form className="stack" key={q.id} onSubmit={submit}>
              <AnswerFields
                q={q}
                draft={draft}
                edit={edit}
                partner={partner.nickname}
                busy={busy}
              />
              {q.mode === "guess" && !draft.predicting ? (
                <button className="primary" disabled={!draft.body || busy}>
                  {t("상대의 선택 예상하기", "Угадать выбор партнёра")}{" "}
                  <Icon name="arrow" size={16} />
                </button>
              ) : (
                <>
                  <small>
                    {t(
                      "둘 다 답하면 공개돼요. 확정한 답은 바꿀 수 없어요.",
                      "Ответы откроются, когда вы оба ответите. После подтверждения изменить ответ нельзя.",
                    )}
                  </small>
                  <button
                    className="primary"
                    disabled={busy || !quizSubmission(q, draft)}
                  >
                    {busy
                      ? t("저장 중…", "Сохраняю…")
                      : q.mode === "guess"
                        ? t(
                            "선택과 예상 함께 확정",
                            "Подтвердить выбор и прогноз",
                          )
                        : t("내 답변 확정", "Подтвердить ответ")}
                  </button>
                </>
              )}
              {draft.predicting && (
                <button
                  type="button"
                  className="link"
                  disabled={busy}
                  onClick={() => edit({ predicting: false })}
                >
                  <Icon name="left" size={15} />{" "}
                  {t("내 선택 다시 보기", "Вернуться к своему выбору")}
                </button>
              )}
              {failed === q.id && error && (
                <Notice
                  text={t(
                    "저장 여부를 확인하지 못했어요. 연결을 확인하고 다시 시도해 주세요.",
                    "Не удалось проверить, сохранился ли ответ. Проверь соединение и попробуй ещё раз.",
                  )}
                />
              )}
            </form>
          )}
          {!q.mine && (
            <div className={styles.next}>
              <button className="link" disabled={busy} onClick={advance}>
                {t("48시간 건너뛰기", "Пропустить на 48 ч")}{" "}
                <Icon name="arrow" size={16} />
              </button>
            </div>
          )}
          {space.couple.shared_ux && !q.other && (
            <button
              type="button"
              className="link"
              disabled={busy || invite.busy}
              onClick={share}
            >
              {invitation
                ? invitation.author_id === uid
                  ? t("초대 취소", "Отменить приглашение")
                  : t("초대 숨기기", "Скрыть приглашение")
                : q.mine
                  ? t(
                      partner.nickname + "에게 초대 보내기",
                      "Пригласить · " + partner.nickname,
                    )
                  : t("이 질문 함께 풀기", "Ответить вместе")}
            </button>
          )}
          {invite.error && (
            <Notice
              text={t(
                "초대를 처리하지 못했어요.",
                "Не удалось изменить приглашение.",
              )}
            />
          )}
        </article>
      )}
      {activeDetail && (
        <Dialog
          title={sections[activeDetail.status][lang]}
          onClose={() => inspect(undefined)}
        >
          <div className={"stack " + styles.game}>
            <small>
              {modes[activeDetail.mode][lang]} {stamp(activeDetail)}
            </small>
            <h3>{activeDetail.question[lang]}</h3>
            <button className="link" onClick={() => star(activeDetail.id)}>
              {prefs.stars.includes(activeDetail.id) ? "★ " : "☆ "}
              {t("즐겨찾기", "В избранное")}
            </button>
            <Results q={activeDetail} partner={partner.nickname} />
            <button className="secondary" onClick={() => inspect(undefined)}>
              {t("돌아가기", "Назад")}
            </button>
          </div>
        </Dialog>
      )}
      {browser && (
        <QuestionList
          rounds={rounds.filter((r) =>
            matches(r, { ...filters, mode: "all" }, prefs),
          )}
          selected={q.id}
          initialMode={filters.mode}
          initialStatus="all"
          choose={(id, m) => {
            filter({ ...filters, mode: m });
            choose(id);
          }}
          close={() => browse(false)}
        />
      )}
    </div>
  );
}

function AnswerFields({
  q,
  draft,
  edit,
  partner,
  busy,
}: {
  q: QuizRound;
  draft: QuizDraft;
  edit: (change: Partial<QuizDraft>) => void;
  partner: string;
  busy: boolean;
}) {
  const { lang, t } = useLocale();
  if (q.mode === "talk") {
    const count = Array.from(draft.body).length;
    return (
      <Field label={t("내 답변", "Мой ответ") + " · " + count + "/240"}>
        <textarea
          required
          rows={3}
          disabled={busy}
          value={draft.body}
          aria-invalid={count > 240}
          onChange={(e) => edit({ body: e.target.value })}
        />
        {count > 240 && (
          <small className="danger" role="alert">
            {t("240자 이내로 줄여 주세요.", "Сократи ответ до 240 символов.")}
          </small>
        )}
      </Field>
    );
  }
  const { predicting } = draft;
  const value = predicting ? draft.prediction : draft.body;
  return (
    <fieldset
      className={styles.choices}
      disabled={busy}
      aria-describedby="quiz-question"
    >
      <legend aria-live="polite">
        {q.mode === "guess" && (predicting ? "2/2 · " : "1/2 · ")}
        {predicting
          ? t("상대의 선택 예상", "Твой прогноз")
          : t("내 선택", "Мой выбор")}
      </legend>
      {predicting && (
        <div className={styles.hint}>
          <strong>
            {t(partner + "의 선택은?", "Что выберет " + partner + "?")}
          </strong>
          {q.id.includes("_") ? (
            <small>
              {t(
                "같은 질문을 보고 상대가 고를 답을 예상해 봐.",
                "Угадай, какой ответ выберет партнёр на этот же вопрос.",
              )}
            </small>
          ) : (
            <small>
              {t(
                "상대 입장에서 골라 보세요. 질문 속 ‘나’는 " +
                  partner +
                  ", ‘너’는 본인이에요.",
                "Посмотри на вопрос глазами партнёра. Теперь «я» — " +
                  partner +
                  ", а «ты» — это ты.",
              )}
            </small>
          )}
        </div>
      )}
      <div className={q.mode === "who" ? styles.whoGrid : undefined}>
        {q.choices.map((choice, index) => (
          <label key={choice.id} className={"option " + styles.choice}>
            <input
              type="radio"
              name={predicting ? "prediction" : "answer"}
              value={choice.id}
              checked={value === choice.id}
              required
              onChange={() =>
                edit(
                  predicting ? { prediction: choice.id } : { body: choice.id },
                )
              }
            />
            <span>
              <b className={styles.letter}>
                {q.mode === "who"
                  ? ["🐶", "🐰", "♡", "–"][index]
                  : choice.id.toUpperCase()}
              </b>{" "}
              {choice[lang]}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

function Verdict({ q, compact = false }: { q: QuizRound; compact?: boolean }) {
  const { t } = useLocale();
  const match = sameChoice(q);
  const hit = predictionHit(q, "mine");
  if (!q.other) return null;
  const message =
    match === true
      ? t("우리 통했어요!", "Мы совпали!")
      : match === false
        ? t("서로 다른 선택이에요", "У нас разный выбор")
        : hit === true
          ? t("내 예상이 맞았어요!", "Прогноз сбылся!")
          : hit === false
            ? t("예상과 다른 선택이에요", "Неожиданный выбор")
            : t("둘의 답변이 열렸어요", "Оба ответа открыты");
  return (
    <div className={compact ? styles.caption : styles.verdict}>
      {(match || hit) && <span aria-hidden="true">♥ </span>}
      {message}
    </div>
  );
}

function Results({ q, partner }: { q: QuizRound; partner: string }) {
  const { lang, t } = useLocale();
  const { space, uid } = useRoom();
  const me = space.members.find((m) => m.user_id === uid)!;
  const ownName = me.nickname;
  return (
    <div className="stack" aria-live="polite">
      {q.other ? (
        <Verdict q={q} />
      ) : (
        <div className={styles.verdict}>
          {t(partner + "의 답변을 기다려요", "Жду ответа · " + partner)}
        </div>
      )}
      <div
        className={q.other && q.mode !== "talk" ? styles.pair : styles.answers}
      >
        {(["mine", "other"] as const).map((side) => {
          const answer = q[side];
          if (!answer) return null;
          const self = side === "mine";
          // Once both have answered, place each forecast next to the choice
          // it was predicting, even when the players chose different options.
          const forecaster = self && q.other ? "other" : "mine";
          const forecast = q[forecaster]?.prediction;
          const hit = predictionHit(q, forecaster);
          const name =
            q.mode === "guess"
              ? self
                ? t("내 선택", "Мой выбор")
                : t(partner + "의 선택", "Выбор · " + partner)
              : self
                ? ownName
                : partner;
          return (
            <div
              className={"answer " + styles.answer}
              data-slot={self ? me.slot : 3 - me.slot}
              key={answer.id}
            >
              <small>
                {(self ? me.slot === 1 : me.slot === 2) ? "🐶 " : "🐰 "}
                {name}
              </small>
              <strong className="preserve">
                {answerText(q, answer.body, lang)}
              </strong>
              {q.mode === "guess" && forecast && (
                <div className={styles.forecast}>
                  <small>
                    {forecaster === "mine"
                      ? t(
                          "내가 예상한 " + partner + "의 선택",
                          "Мой прогноз · " + partner,
                        )
                      : t(partner + "의 예상", "Прогноз · " + partner)}
                  </small>
                  <span>{answerText(q, forecast, lang)}</span>
                  {hit !== null && (
                    <b>
                      {hit
                        ? t("예측 성공!", "Точно в цель!")
                        : t("실제 선택은 달랐어요", "Выбор оказался другим")}
                    </b>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {!q.other && (
        <small>
          <Icon name="lock" size={15} />{" "}
          {t(
            "둘 다 답하면 서로의 답이 열려요.",
            "Ответы откроются, когда вы оба ответите.",
          )}
        </small>
      )}
    </div>
  );
}

function QuestionList({
  rounds,
  selected,
  initialMode,
  initialStatus,
  choose,
  close,
}: {
  rounds: QuizRound[];
  selected: string;
  initialMode: Mode;
  initialStatus: Status;
  choose: (id: string, mode: Mode) => void;
  close: () => void;
}) {
  const { lang, t } = useLocale();
  const [mode, setMode] = useState(initialMode);
  const [status, setStatus] = useState(initialStatus);
  const [limit, show] = useState(40);
  const pool = rounds.filter((q) => mode === "all" || mode === q.mode);
  const shown = pool.filter((q) => status === "all" || status === q.status);
  return (
    <Dialog title={t("질문 목록", "Все вопросы")} onClose={close}>
      <div className="stack">
        <Field label={t("게임 모드", "Режим игры")}>
          <select
            value={mode}
            onChange={(e) => setMode(e.target.value as Mode)}
          >
            <option value="all">{t("모든 모드", "Все режимы")}</option>
            {Object.entries(modes).map(([key, title]) => (
              <option key={key} value={key}>
                {title[lang]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("진행 상태", "Статус")}>
          <select
            value={status}
            onChange={(e) => setStatus(e.target.value as Status)}
          >
            <option value="all">
              {t("전체", "Все")} · {pool.length}
            </option>
            {Object.entries(statuses).map(([key, title]) => (
              <option key={key} value={key}>
                {title[lang]} · {pool.filter((q) => q.status === key).length}
              </option>
            ))}
          </select>
        </Field>
        {!shown.length && (
          <p className="muted">
            {t(
              "이 조건에 맞는 질문이 없어요.",
              "С такими фильтрами вопросов нет.",
            )}
          </p>
        )}
        {shown.slice(0, limit).map((q) => (
          <button
            key={q.id}
            className={styles.item}
            aria-current={q.id === selected}
            onClick={() => choose(q.id, mode)}
          >
            <small>
              {rounds.indexOf(q) + 1} · {modes[q.mode][lang]} ·{" "}
              {statuses[q.status][lang]}
            </small>
            <strong>{q.question[lang]}</strong>
          </button>
        ))}
        {limit < shown.length && (
          <button className="secondary" onClick={() => show(limit + 40)}>
            {t("더 보기", "Ещё")}
          </button>
        )}
      </div>
    </Dialog>
  );
}
