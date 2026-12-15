import { test } from "node:test";
import assert from "node:assert/strict";
import { koreaDay, plusDays } from "../lib/calendar.ts";
import { questions } from "../lib/model.ts";
import {
  answerText, nextOpen, predictionHit, questionOfDay, quiz, quizRounds, quizSubmission, resumeQuiz,
} from "../lib/quiz.ts";

const get = id => quiz.find(q => q.id === id);
const row = (author_id, question, body, prediction = null) => ({
  id: question + author_id, author_id, question, body, prediction,
});

test("화면 이동 후 내 예측 단계만 복원하고 다른 로그인이나 커플로 초안을 넘기지 않음", () => {
  const session = { uid: "A", couple: "pair", mode: "guess", pinned: "guess11",
    drafts: { guess11: { body: "a", predicting: true, prediction: "b" } } };
  assert.equal(resumeQuiz(session, "A", "pair"), session);
  assert.equal(resumeQuiz(session, "B", "pair"), undefined);
  assert.equal(resumeQuiz(session, "A", "different"), undefined);
  assert.equal(resumeQuiz(null, "A", "pair"), undefined);
});

test("퀴즈 66개, 두 언어, 모드·선택지·질문 ID 일치", () => {
  assert.equal(quiz.length, 66);
  assert.equal(new Set(quiz.map(q => q.id)).size, 66);
  for (const mode of ["balance", "guess", "talk"]) {
    for (let i = 1; i <= 20; i++) {
      const id = mode + String(i).padStart(2, "0");
      assert.equal(get(id).mode, mode);
    }
  }
  for (const q of quiz) {
    assert.deepEqual(q.choices.map(c => c.id), q.mode === "talk" ? [] : ["a", "b"]);
    for (const field of [q.question, ...q.choices]) {
      assert.match(field.ko, /[가-힣]/u);
      assert.match(field.ru, /[а-яё]/iu);
      assert.doesNotMatch(field.ko + field.ru, /<br/i);
    }
  }
});

test("기존 6문항은 질문별 정확한 선택지만 번역하고 그 외 답변의 원문을 유지", () => {
  for (const original of questions) {
    const q = get(original.id);
    assert.equal(q.question.ko, original.text);
    assert.deepEqual(q.choices.map(c => c.ko), original.choices);
    for (const c of q.choices) {
      assert.equal(answerText(q, c.ko, "ru"), c.ru);
      assert.equal(answerText(q, c.id, "ru"), c.ru);
      assert.equal(answerText(q, c.id, "ko"), c.ko);
      assert.equal(answerText(q, c.ko + " ", "ru"), c.ko + " ");
    }
    assert.equal(answerText(q, "старый ответ", "ko"), "старый ответ");
  }
  const label = "목적지 없이 산책";
  assert.equal(answerText(get("walk"), label, "ru"), "Прогуляемся без плана");
  assert.equal(answerText(get("photo"), label, "ru"), label);
  for (const id of ["first", "language", "next", "talk02"]) {
    assert.equal(answerText(get(id), label, "ru"), label);
    assert.equal(answerText(get(id), "a", "ko"), "a");
  }
});

test("서울 자정에 오늘의 질문이 변경되고 두 사람의 진도와 무관하게 66일간 순환", () => {
  const last = koreaDay(new Date("2026-12-15T14:59:59.999Z"));
  const next = koreaDay(new Date("2026-12-15T15:00:00Z"));
  assert.notEqual(questionOfDay(last), questionOfDay(next));
  const ids = new Set(quiz.map((_, i) => questionOfDay(plusDays(next, i))));
  assert.deepEqual(ids, new Set(quiz.map(q => q.id)));
  assert.equal(questionOfDay(next), questionOfDay(plusDays(next, 66)));
  const daily = questionOfDay(next);
  const mine = quizRounds([row("A", daily, "a")], "A", "B");
  const theirs = quizRounds([], "B", "A");
  assert.equal(nextOpen(theirs, "")?.id, "walk");
  assert.notEqual(nextOpen(mine, daily)?.id, daily);
  assert.equal(questionOfDay(next), daily);
});

test("아직 안 푼 문제, 내 답변 대기, 둘의 기록을 분리하고 미공개 정보로 상태를 바꾸지 않음", () => {
  const first = row("A", "guess11", "a", "b");
  const hidden = quizRounds([first], "B", "A");
  assert.deepEqual(hidden, quizRounds([], "B", "A"));
  const own = quizRounds([first], "A", "B").find(q => q.id === first.question);
  assert.equal(own.status, "waiting");
  assert.deepEqual(own.mine, first);
  assert.equal(predictionHit(own, "mine"), null);
  const pool = hidden.filter(q => q.mode === "guess");
  assert.equal(nextOpen(pool, "guess20").id, "guess01");
  assert.equal(nextOpen([own], own.id), undefined);
});

test("서로 다른 실제 선택과 두 개의 맞는 예측을 각자 시점에서 비교", () => {
  const first = row("A", "guess11", "a", "b");
  const second = row("B", "guess11", "b", "a");
  for (const [a,b] of [["A","B"],["B","A"]]) {
    const q = quizRounds([first, second], a, b).find(item => item.id === "guess11");
    assert.equal(q.status, "together");
    assert.equal(predictionHit(q, "mine"), true);
    assert.equal(predictionHit(q, "other"), true);
    const wrong = { ...q, mine: { ...q.mine, prediction: q.mine.body } };
    assert.equal(predictionHit(wrong, "mine"), false);
    assert.equal(predictionHit(wrong, "other"), true);
  }
  const q = quizRounds([row("A","talk01","a"), row("B","talk01","b")], "A", "B")
    .find(item => item.id === "talk01");
  assert.equal(predictionHit(q, "mine"), null);
});

test("퀴즈는 예측과 선택을 한 번에 제출하며 주관식은 유니코드 240자까지 허용", () => {
  const q = get("guess11");
  assert.equal(quizSubmission(q, { body: "a" }), null);
  assert.equal(quizSubmission(q, { body: "a", prediction: "c" }), null);
  assert.equal(quizSubmission(q, { body: "abc", prediction: "a" }), null);
  assert.deepEqual(quizSubmission(q, { body: "a", prediction: "b" }), {
    question: "guess11", body: "a", prediction: "b",
  });
  assert.equal(quizSubmission(get("balance01"), { body: "a", prediction: "a" }), null);
  assert.equal(quizSubmission(get("talk01"), { body: " \t\n " }), null);
  assert.equal(quizSubmission(get("talk01"), { body: "😃".repeat(240) }).body, "😃".repeat(240));
  assert.equal(quizSubmission(get("talk01"), { body: "😃".repeat(241) }), null);
});
