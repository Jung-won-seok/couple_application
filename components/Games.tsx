"use client";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { db, check } from "../lib/db";
import type { Answer } from "../lib/model";
import {
  answerText,
  playQueue,
  quizHistory,
  gameStats,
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
import { useLocale } from "./Language";
import { useRoom } from "./room";
import { Dialog, Field, Icon, Notice, useAction } from "./ui";
import { useQuizMarks } from "./useQuizMarks";
import styles from "./Games.module.css";

const modes = {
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
  const { space, uid, today, refresh, quizSession } = useRoom();
  const { lang, t, locale } = useLocale();
  const partner = space.members.find((m) => m.user_id !== uid)!;
  const daily = questionOfDay(today);
  const [session] = useState(() => resumeQuiz(quizSession?.current, uid, space.couple.id));
  const [mode, setMode] = useState<Mode>(initial ? "all" : (session?.mode ?? "all"));
  const [browser, browse] = useState(false);
  const [tab, setTab] = useState<Tab>("open");
  const [detail, inspect] = useState<string>();
  const [drafts, setDrafts] = useState<Record<string, QuizDraft>>(session?.drafts ?? {});
  const [skipped, skip] = useState<string[]>(session?.skipped ?? []);
  const [confirmed, setConfirmed] = useState<Answer[]>([]);
  const rounds = quizRounds([...confirmed, ...space.answers], uid, partner.user_id);
  const invites = (space.invites ?? [])
    .filter((i) => i.author_id === partner.user_id)
    .map((i) => i.question);
  const queue = playQueue(rounds, daily, invites, drafts, skipped, mode);
  // Pin an open question during editing and keep its result on screen after save.
  // A new visit starts with an unanswered question, never yesterday's result.
  const [pinned, select] = useState<string | undefined>(
    () =>
      initial ??
      queue.find((q) => q.id === session?.pinned && drafts[q.id]?.body)?.id ??
      queue[0]?.id,
  );
  const q = rounds.find((item) => item.id === pinned) ?? queue[0] ?? rounds[0];
  const next = queue.find((item) => item.id !== q.id);
  const activeDetail = rounds.find((item) => item.id === detail && item.mine);
  const { marks, sent } = useQuizMarks(
    "saitnal:games:" + space.couple.id + ":" + uid,
    rounds,
    activeDetail?.id ?? (tab === "open" && pinned && !browser ? q.id : undefined),
  );
  const stats = gameStats(rounds);
  const waiting = quizHistory(rounds, "waiting", marks);
  const together = quizHistory(rounds, "together", marks);
  const lists = { open: queue, waiting, together };
  const unread = together.filter((item) => !marks[item.id]?.seen).length;
  const date = (n: number) =>
    new Date(n).toLocaleDateString(locale, {
      timeZone: "Asia/Seoul",
      year: "numeric",
      month: "short",
      day: "numeric",
    });
  function stamp(item: QuizRound) {
    const mark = marks[item.id];
    if (item.other && mark?.arrived) return t("결과 수신 · ", "Получено · ") + date(mark.arrived);
    if (mark?.sent) return t("내 답변 · ", "Мой ответ · ") + date(mark.sent);
    return "";
  }
  useLayoutEffect(() => {
    if (quizSession)
      quizSession.current = {
        uid,
        couple: space.couple.id,
        drafts,
        mode,
        pinned: q.mine ? undefined : pinned,
        skipped,
      };
  }, [quizSession, uid, space.couple.id, drafts, mode, pinned, skipped, q.mine]);
  const draft = drafts[q.id] ?? { body: "" };
  const { busy, error, run } = useAction();
  const heading = useRef<HTMLHeadingElement>(null);
  const resultButton = useRef<HTMLButtonElement>(null);
  // Keep the next step above the bottom navigation after the keyboard closes.
  useLayoutEffect(() => {
    if (!q.mine || tab !== "open" || busy || detail || browser) return;
    const frame = requestAnimationFrame(() => {
      const button = resultButton.current;
      if (!button || !heading.current) return;
      const bottom = document.querySelector("nav.tabs")?.getBoundingClientRect().top ?? innerHeight;
      const overflow = button.getBoundingClientRect().bottom - bottom + 12;
      const available = heading.current.getBoundingClientRect().top - 12;
      if (overflow > 0 && available > 0) window.scrollBy(0, Math.min(overflow, available));
    });
    return () => cancelAnimationFrame(frame);
  }, [q.mine, q.other, busy, tab, detail, browser]);
  const [failed, setFailed] = useState("");

  const [status, notify] = useState("");
  useLayoutEffect(() => notify(""), [lang, q.id]);
  const invitation = space.invites?.find((x) => x.question === q.id);
  const invite = useAction();
  function share() {
    void invite.run(async () => {
      const table = db().from("quiz_invites");
      if (invitation) check(await table.delete().eq("id", invitation.id));
      else check(await table.insert({ couple_id: space.couple.id, question: q.id }));
      await refresh();
    });
  }
  function choose(id: string, filter: Mode) {
    const item = rounds.find((r) => r.id === id);
    if (!item) return;
    browse(false);
    if (item.mine) {
      inspect(id);
      return;
    }
    select(id);
    setTab("open");
    setMode(filter);
    setFailed("");
    inspect(undefined);
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "nearest" });
    });
  }
  function switchTab(target: Tab) {
    if (target === "open" && (q.mine || !pinned)) {
      select(queue[0]?.id);
    }
    setTab(target);
  }
  function advance() {
    if (!next) return;
    if (!q.mine) skip((old) => [...old.filter((id) => id !== q.id), q.id]);
    choose(next.id, mode);
  }
  function edit(change: Partial<QuizDraft>) {
    select(q.id);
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
      setConfirmed((all) => [...all, saved.data]);
      setDrafts((all) => {
        const copy = { ...all };
        delete copy[q.id];
        return copy;
      });
      notify(
        duplicate
          ? t("이미 확정한 답변을 불러왔어요.", "Показываю уже сохранённый ответ.")
          : t("내 답변을 저장했어요.", "Твой ответ сохранён."),
      );
      await refresh();
    });
  }

  return (
    <div className={"stack " + styles.game}>
      <div className={styles.tabs} role="group" aria-label={t("게임 진행", "Игра и ответы")}>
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
              {key === "together" && unread > 0 && <i aria-label={t("새 결과", "Новые ответы")} />}
            </b>
            <span>{sections[key][lang]}</span>
          </button>
        ))}
      </div>
      {tab !== "open" ? (
        <>
          <div className={styles.row}>
            <strong>
              {tab === "waiting"
                ? t(partner.nickname + "의 답변을 기다려요", "Жду ответа · " + partner.nickname)
                : t("함께 답한 질문 " + stats.count + "개", "Наши ответы · " + stats.count)}
            </strong>
            <button className="link" onClick={() => switchTab("open")}>
              {t("게임하기", "Играть")}
            </button>
          </div>
          {tab === "together" && stats.count > 0 && (
            <>
              <details className={styles.summary}>
                <summary>{t("우리의 게임 통계", "Наша статистика")}</summary>
                <p>
                  {t("같은 선택 · 밸런스 게임", "Совпадения · выбор")}{" "}
                  <b>
                    {stats.matches}/{stats.comparable}
                    {stats.comparable > 0
                      ? " · " + Math.round((100 * stats.matches) / stats.comparable) + "%"
                      : ""}
                  </b>
                </p>
                <p>{t("마음 맞히기 성공", "Верные прогнозы")}</p>
                <div className={styles.pair}>
                  <b>
                    {t("나", "Я")} · {stats.mine}
                  </b>
                  <b>
                    {partner.nickname} · {stats.other}
                  </b>
                </div>
              </details>
              <small>
                {t(
                  "이 기기에서 결과를 처음 받은 순서예요. NEW는 아직 열지 않은 기록이에요.",
                  "Сначала последние полученные на этом устройстве. NEW — ещё не открытые ответы.",
                )}
              </small>
            </>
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
          {lists[tab].map((item) => (
            <button className={styles.item} key={item.id} onClick={() => inspect(item.id)}>
              <div className={styles.row}>
                <span className="mini-pill">{modes[item.mode][lang]}</span>
                {item.other && !marks[item.id]?.seen && <b className={styles.new}>NEW</b>}
                {stamp(item) && <small>{stamp(item)}</small>}
              </div>
              <strong>{item.question[lang]}</strong>
              {item.other && <Verdict q={item} compact />}
            </button>
          ))}
        </>
      ) : !pinned && !queue.length ? (
        <div className={styles.empty}>
          <h2>{t("모든 질문에 답했어요!", "Все ответы готовы!")}</h2>
          <button className="primary" onClick={() => setTab("together")}>
            {t("함께한 기록 보기", "Посмотреть историю")}
          </button>
        </div>
      ) : (
        <article key={q.id} className={"question-card " + styles.card} aria-busy={busy}>
          {invites.includes(q.id) && !q.mine && (
            <div className={styles.invited}>
              {t(partner.nickname + "의 초대가 왔어요", "Приглашение от " + partner.nickname)}
            </div>
          )}
          <div className={styles.row}>
            <span className="mini-pill">
              {q.id === daily ? t("오늘의 질문 · ", "Вопрос дня · ") : ""}
              {modes[q.mode][lang]}
            </span>
            <small>#{String(rounds.indexOf(q) + 1).padStart(2, "0")}</small>
          </div>
          <h2 tabIndex={-1} ref={heading} id="quiz-question">
            {q.question[lang]}
          </h2>
          {q.mine ? (
            <>
              {status && <small role="status">{status}</small>}
              <Results q={q} partner={partner.nickname} />
              {!next && <p>{t("모든 질문에 답했어요!", "Все ответы готовы!")}</p>}
              <button
                type="button"
                ref={resultButton}
                className="primary wide"
                disabled={busy}
                onClick={() => (next ? advance() : setTab("together"))}
              >
                {next
                  ? t("다음 질문", "Следующий вопрос")
                  : t("함께한 기록 보기", "Посмотреть историю")}{" "}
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
                  <button className="primary" disabled={busy || !quizSubmission(q, draft)}>
                    {busy
                      ? t("저장 중…", "Сохраняю…")
                      : q.mode === "guess"
                        ? t("선택과 예상 함께 확정", "Подтвердить выбор и прогноз")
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
          {!q.mine && next && (
            <div className={styles.next}>
              <button className="link" disabled={busy} onClick={advance}>
                {t("다른 질문 보기", "Другой вопрос")} <Icon name="arrow" size={16} />
              </button>
            </div>
          )}
          {space.couple.shared_ux && !q.other && (
            <button type="button" className="link" disabled={busy || invite.busy} onClick={share}>
              {invitation
                ? invitation.author_id === uid
                  ? t("초대 취소", "Отменить приглашение")
                  : t("초대 숨기기", "Скрыть приглашение")
                : q.mine
                  ? t(partner.nickname + "에게 초대 보내기", "Пригласить · " + partner.nickname)
                  : t("이 질문 함께 풀기", "Ответить вместе")}
            </button>
          )}
          <Notice text={invite.error} />
        </article>
      )}
      <div className={styles.row}>
        <button className="link" disabled={busy} onClick={() => browse(true)}>
          <Icon name="cards" size={17} /> {t("질문 목록", "Все вопросы")}
        </button>
        <button className="link" disabled={busy} onClick={() => choose(daily, "all")}>
          <Icon name="spark" size={15} /> {t("오늘의 질문", "Вопрос дня")}
        </button>
      </div>
      {activeDetail && (
        <Dialog title={sections[activeDetail.status][lang]} onClose={() => inspect(undefined)}>
          <div className={"stack " + styles.game}>
            <small>
              {modes[activeDetail.mode][lang]} {stamp(activeDetail)}
            </small>
            <h3>{activeDetail.question[lang]}</h3>
            <Results q={activeDetail} partner={partner.nickname} />
            <button className="secondary" onClick={() => inspect(undefined)}>
              {t("돌아가기", "Назад")}
            </button>
          </div>
        </Dialog>
      )}
      {browser && (
        <QuestionList
          rounds={rounds}
          selected={q.id}
          initialMode={mode}
          initialStatus="all"
          choose={choose}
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
    <fieldset className={styles.choices} disabled={busy} aria-describedby="quiz-question">
      <legend aria-live="polite">
        {q.mode === "guess" && (predicting ? "2/2 · " : "1/2 · ")}
        {predicting ? t("상대의 선택 예상", "Твой прогноз") : t("내 선택", "Мой выбор")}
      </legend>
      {predicting && (
        <div className={styles.hint}>
          <strong>{t(partner + "의 선택은?", "Что выберет " + partner + "?")}</strong>
          <small>
            {t(
              "상대 입장에서 골라 보세요. 질문 속 ‘나’는 " + partner + ", ‘너’는 본인이에요.",
              "Посмотри на вопрос глазами партнёра. Теперь «я» — " + partner + ", а «ты» — это ты.",
            )}
          </small>
        </div>
      )}
      {q.choices.map((choice) => (
        <label key={choice.id} className={"option " + styles.choice}>
          <input
            type="radio"
            name={predicting ? "prediction" : "answer"}
            value={choice.id}
            checked={value === choice.id}
            required
            onChange={() => edit(predicting ? { prediction: choice.id } : { body: choice.id })}
          />
          <span>
            <b className={styles.letter}>{choice.id.toUpperCase()}</b> {choice[lang]}
          </span>
        </label>
      ))}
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
      <div className={q.other && q.mode !== "talk" ? styles.pair : styles.answers}>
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
              <strong className="preserve">{answerText(q, answer.body, lang)}</strong>
              {q.mode === "guess" && forecast && (
                <div className={styles.forecast}>
                  <small>
                    {forecaster === "mine"
                      ? t("내가 예상한 " + partner + "의 선택", "Мой прогноз · " + partner)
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
          {t("둘 다 답하면 서로의 답이 열려요.", "Ответы откроются, когда вы оба ответите.")}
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
  const pool = rounds.filter((q) => mode === "all" || mode === q.mode);
  const shown = pool.filter((q) => status === "all" || status === q.status);
  return (
    <Dialog title={t("질문 목록", "Все вопросы")} onClose={close}>
      <div className="stack">
        <Field label={t("게임 모드", "Режим игры")}>
          <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
            <option value="all">{t("모든 모드", "Все режимы")}</option>
            {Object.entries(modes).map(([key, title]) => (
              <option key={key} value={key}>
                {title[lang]}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t("진행 상태", "Статус")}>
          <select value={status} onChange={(e) => setStatus(e.target.value as Status)}>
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
            {t("이 조건에 맞는 질문이 없어요.", "С такими фильтрами вопросов нет.")}
          </p>
        )}
        {shown.map((q) => (
          <button
            key={q.id}
            className={styles.item}
            aria-current={q.id === selected}
            onClick={() => choose(q.id, mode)}
          >
            <small>
              {rounds.indexOf(q) + 1} · {modes[q.mode][lang]} · {statuses[q.status][lang]}
            </small>
            <strong>{q.question[lang]}</strong>
          </button>
        ))}
      </div>
    </Dialog>
  );
}
