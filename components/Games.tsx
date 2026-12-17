"use client";

import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { db, check } from "../lib/db";
import type { Answer } from "../lib/model";
import {
  answerText,
  nextOpen,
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
type Status = QuizRound["status"] | "all";

export function Games({ initial }: { initial?: string }) {
  const { space, uid } = useRoom();
  return <QuizPanel initial={initial} key={uid + ":" + space.couple.id} />;
}

function QuizPanel({ initial }: { initial?: string }) {
  const { space, uid, today, refresh, quizSession } = useRoom();
  const { lang, t } = useLocale();
  const partner = space.members.find((m) => m.user_id !== uid)!;
  const daily = questionOfDay(today);
  const [session] = useState(() => resumeQuiz(quizSession?.current, uid, space.couple.id));
  // Follow Seoul midnight until the player has opened a specific question
  // or started a draft. Never swap the question underneath an active form.
  const [pinned, select] = useState(initial ?? session?.pinned);
  const selected = pinned ?? daily;
  const [mode, setMode] = useState<Mode>(initial ? "all" : (session?.mode ?? "all"));
  const [browser, browse] = useState<Status | null>(null);
  const [drafts, setDrafts] = useState<Record<string, QuizDraft>>(session?.drafts ?? {});
  // Switching tabs may unmount this panel. Restore only this player's drafts,
  // in memory, and clear them with the signed-in session.
  useLayoutEffect(() => {
    if (quizSession) quizSession.current = { uid, couple: space.couple.id, drafts, mode, pinned };
  }, [quizSession, uid, space.couple.id, drafts, mode, pinned]);
  // A successful first submission does not change the public revision. Keep
  // the returned, own row visible even if the subsequent room refresh fails.
  const [confirmed, setConfirmed] = useState<Answer[]>([]);
  const rounds = quizRounds([...confirmed, ...space.answers], uid, partner.user_id);
  const q = rounds.find((item) => item.id === selected)!;
  const pool = rounds.filter((item) => mode === "all" || mode === item.mode);
  const next = nextOpen(pool, q.id);
  const suggestion = nextOpen(rounds, q.id) ?? (!q.mine ? q : undefined);
  const completed = rounds.filter((item) => item.mine).length;
  const draft = drafts[q.id] ?? { body: "" };
  const { busy, error, run } = useAction();
  const heading = useRef<HTMLHeadingElement>(null);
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
    select(id === daily && filter === "all" && !drafts[id] ? undefined : id);
    setMode(filter);
    browse(null);
    setFailed("");
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      heading.current?.scrollIntoView({ block: "nearest" });
    });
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
      {space.invites
        ?.filter(
          (i) =>
            i.author_id !== uid &&
            i.question !== q.id &&
            rounds.some((x) => x.id === i.question && !x.mine),
        )
        .map((i) => (
          <button className="secondary" key={i.id} onClick={() => choose(i.question, "all")}>
            {t("함께 풀기", "Ответить вместе")} ·{" "}
            {rounds.find((x) => x.id === i.question)?.question[lang]}
          </button>
        ))}
      <section className={styles.progress}>
        <div className={styles.row}>
          <strong>
            {t("내 진행률", "Мой прогресс")} · {completed}/{rounds.length}
          </strong>
          <button className="link" disabled={busy} onClick={() => browse("all")}>
            <Icon name="cards" size={17} /> {t("질문 목록", "Все вопросы")}
          </button>
        </div>
        <progress
          aria-label={t("내 진행률", "Мой прогресс")}
          value={completed}
          max={rounds.length}
        />
        <div className={styles.shortcuts}>
          {(["waiting", "together"] as const).map((status) => (
            <button key={status} disabled={busy} onClick={() => browse(status)}>
              {statuses[status][lang]}{" "}
              <b>{rounds.filter((item) => item.status === status).length}</b>
            </button>
          ))}
        </div>
      </section>
      <div className={styles.shortcuts}>
        <button
          className="secondary"
          aria-pressed={daily === q.id}
          disabled={busy}
          onClick={() => choose(daily, "all")}
        >
          <Icon name="spark" size={16} /> {t("오늘의 질문", "Вопрос дня")}
        </button>
        <button
          className="secondary"
          disabled={busy || !suggestion}
          onClick={() => suggestion && choose(suggestion.id, "all")}
        >
          {statuses.open[lang]} <Icon name="arrow" size={16} />
        </button>
      </div>
      <article className={"question-card " + styles.card} aria-busy={busy}>
        <div className={styles.row}>
          <span className="mini-pill">{modes[q.mode][lang]}</span>
          <small>
            {String(rounds.indexOf(q) + 1).padStart(2, "0")} / {rounds.length}
          </small>
        </div>
        <h2 tabIndex={-1} ref={heading} id="quiz-question">
          {q.question[lang]}
        </h2>
        {q.mine ? (
          <Results q={q} partner={partner.nickname} />
        ) : (
          <form className="stack" key={q.id} onSubmit={submit}>
            <AnswerFields q={q} draft={draft} edit={edit} partner={partner.nickname} busy={busy} />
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
                <Icon name="left" size={15} /> {t("내 선택 다시 보기", "Вернуться к своему выбору")}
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
        {status && (
          <p className="info" role="status">
            {status}
          </p>
        )}
        <div className={styles.next}>
          {next ? (
            <button className="link" disabled={busy} onClick={() => choose(next.id, mode)}>
              {q.mine
                ? t("다음 미답변 질문", "Следующий вопрос без ответа")
                : t("건너뛰기", "Пропустить")}
              <Icon name="arrow" size={16} />
            </button>
          ) : (
            <button className="link" disabled={busy} onClick={() => browse("all")}>
              {t("다른 질문 보기", "Другие вопросы")} <Icon name="cards" size={16} />
            </button>
          )}
        </div>
        {space.couple.shared_ux && !q.other && (
          <button type="button" className="link" disabled={invite.busy} onClick={share}>
            {invitation
              ? invitation.author_id === uid
                ? t("초대 취소", "Отменить приглашение")
                : t("초대 숨기기", "Скрыть приглашение")
              : t("이 질문 함께 풀기", "Ответить вместе")}
          </button>
        )}
        <Notice text={invite.error} />
      </article>
      {browser && (
        <QuestionList
          rounds={rounds}
          selected={selected}
          initialMode={browser === "all" ? mode : "all"}
          initialStatus={browser}
          choose={choose}
          close={() => browse(null)}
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
          rows={4}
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
          <strong>{t(partner + "이라면?", "Что выберет " + partner + "?")}</strong>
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

function Results({ q, partner }: { q: QuizRound; partner: string }) {
  const { lang, t } = useLocale();
  const ownName = t("나", "Я");
  return (
    <div className="stack" aria-live="polite">
      <div className={q.other && q.mode === "balance" ? styles.pair : styles.answers}>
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
            <div className={"answer " + styles.answer} key={answer.id}>
              <small>{name}</small>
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
