import { test } from "node:test";
import assert from "node:assert/strict";
import { koreaDay, plusDays } from "../lib/calendar.ts";
import { questions } from "../lib/model.ts";
import {
  playQueue, sameChoice, quizHistory, answerText, nextOpen, predictionHit, questionOfDay, legacyQuiz as quiz, ordinary, quizRounds as allRounds, quizSubmission, resumeQuiz,
} from "../lib/quiz.ts";

const quizRounds=(rows,me,them)=>allRounds(rows,me,them,quiz);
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

test("서울 자정에 오늘의 질문이 변경되고 두 사람의 진도와 무관하게 모든 기본 문항을 한 번씩 순환", () => {
  const last = koreaDay(new Date("2026-12-15T14:59:59.999Z"));
  const next = koreaDay(new Date("2026-12-15T15:00:00Z"));
  assert.notEqual(questionOfDay(last), questionOfDay(next));
  const ids = new Set(ordinary.map((_, i) => questionOfDay(plusDays(next, i))));
  assert.deepEqual(ids, new Set(ordinary.map(q => q.id)));
  assert.equal(questionOfDay(next), questionOfDay(plusDays(next, ordinary.length)));
  const daily = questionOfDay(next);
  const mine = allRounds([row("A", daily, "a")], "A", "B");
  const theirs = allRounds([], "B", "A");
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

test("초대와 작성 중 질문, 오늘의 질문, 새 질문, 건너뛴 질문 순으로 추천", () => {
  const rounds = quizRounds([row("A","first","안녕")],"A","B");
  const queue=playQueue(rounds,"photo",["first","guess03"],{talk04:{body:"hi"}},["walk","weekend"]);
  assert.deepEqual(queue.slice(0,3).map(q=>q.id),["guess03","talk04","photo"]);
  assert.deepEqual(queue.slice(-2).map(q=>q.id),["walk","weekend"]);
  assert.equal(new Set(queue.map(q=>q.id)).size,65);
  assert.ok(queue.every(q=>!q.mine));
  assert.equal(playQueue(rounds,"photo",["guess03"],{},["guess03"])[0].id,"photo");
  assert.equal(playQueue(rounds,"photo",[],{},[],"guess")[0].mode,"guess");
});

test("두 계정에서 66개 질문이 중복 없이 미답변, 대기, 기록으로 이동",()=>{
  const answers=[];
  for(const n of [0,1,2]){
    if(n) answers.push(row(n===1?"A":"B","walk","a"));
    for(const [uid,peer] of [["A","B"],["B","A"]]){
      const rounds=quizRounds(answers,uid,peer);
      const mine=n===2 || (n===1 && uid==="A");
      const open=playQueue(rounds,"walk",[],{},[]);
      const waiting=quizHistory(rounds,"waiting",{});
      const together=quizHistory(rounds,"together",{});
      assert.deepEqual([open.length,waiting.length,together.length],[mine?65:66,Number(mine&&n===1),Number(n===2)]);
      assert.equal(new Set([...open,...waiting,...together].map(q=>q.id)).size,66);
    }
  }
});

test("함께한 기록은 완료한 질문만 수신 순으로 보여 주고 개별 결과를 보존",()=>{
  const rounds=quizRounds([
    row("A","walk","목적지 없이 산책"),row("B","walk","a"),
    row("A","photo","legacy"),row("B","photo","legacy"),
    row("A","talk01","yes"),row("B","talk01","yes"),
    row("A","balance01","a"),row("B","balance01","b"),
    row("A","guess01","a","b"),row("B","guess01","b","b"),
    row("A","guess02","b","a"),
  ],"A","B");
  assert.equal(sameChoice(rounds.find(q=>q.id==="photo")),null);
  assert.equal(quizHistory(rounds,"together",{}).length,5);
  assert.equal(sameChoice(rounds.find(q=>q.id==="walk")),true);
  assert.equal(sameChoice(rounds.find(q=>q.id==="balance01")),false);
  const guess=rounds.find(q=>q.id==="guess01");
  assert.equal(predictionHit(guess,"mine"),true);
  assert.equal(predictionHit(guess,"other"),false);
  const marks={walk:{arrived:1},guess01:{arrived:3},photo:{arrived:2}};
  assert.deepEqual(quizHistory(rounds,"together",marks).slice(0,3).map(q=>q.id),["guess01","photo","walk"]);
});

test("필터 모드가 끝나도 마지막 질문을 표시하고 전체 완료 후에는 다시 추천하지 않음",()=>{
  const rows=quiz.slice(1).map(q=>row("A",q.id,"a"));
  assert.deepEqual(playQueue(quizRounds(rows,"A","B"),"photo",[],{},["walk"],"guess").map(q=>q.id),["walk"]);
  rows.push(row("A","walk","b"));
  assert.equal(playQueue(quizRounds(rows,"A","B"),"photo",["photo"],{},[]).length,0);
});

import { quiz as catalog, draw, candidates, emptyPrefs, quizPrefsKey, matches, resetFilters, snoozeMs, nightWeight } from "../lib/quiz.ts";
import { topics, privateIds, moods } from "../lib/quizTopics.ts";
import expanded from "../lib/quizExpansion.json" with { type:"json" };

test("신규 공개 570개와 서버 전용 30개, 주제와 점수, 번역의 일관성",()=>{
  const allIds=[...catalog.map(x=>x.id),...privateIds];
  assert.equal(allIds.length,666);
  assert.equal(new Set(allIds).size,666);
  assert.equal(privateIds.length,30);
  assert.equal(Object.keys(topics).length,20);
  for(const key of Object.keys(topics)){
    assert.equal(expanded.filter(x=>x.category===key).length,key==="intimate"?0:30);
  }
  for(const [key,count] of Object.entries({balance:200,guess:150,talk:150,who:100})){
    for(let i=1;i<=count;i++) assert.ok(allIds.includes(key+"_"+String(i).padStart(3,"0")));
  }
  assert.equal(expanded.filter(q=>q.mode==="who"&&q.category!=="whoever").length,70);
  assert.deepEqual([1,2,3].map(l=>expanded.filter(q=>q.level===l).length),[286,263,21]);
  for(const lang of ["ko","ru"]){
    assert.equal(new Set(catalog.map(x=>x.question[lang].replace(/[\p{P}\s]/gu,"").toLowerCase())).size,catalog.length);
  }
  for(const q of catalog){
    assert.ok(topics[q.category] && q.tags.every(k=>moods[k]));
    assert.deepEqual(q.choices.map(c=>c.id),q.mode==="talk"?[]:q.mode==="who"?["member_1","member_2","both","neither"]:["a","b"]);
    for(const item of [q.question,...q.choices])assert.ok(item.ko.trim() && item.ru.trim());
    if(q.scoreBreakdown)assert.equal(Object.values(q.scoreBreakdown).reduce((a,b)=>a+b),q.estimatedScore);
  }
});
test("두 언어에서 계정 기준 누가 더 16개 조합과 잘못된 보기",()=>{
  const card=catalog.find(x=>x.mode==="who");
  for(const x of card.choices)for(const y of card.choices)for(const [a,b] of [["A","B"],["B","A"]]){
    const [r]=allRounds([row("A",card.id,x.id),row("B",card.id,y.id)],a,b,[card]);
    assert.equal(sameChoice(r),x.id===y.id);
    assert.equal(answerText(r,x.id,"ru"),x.ru);
    assert.equal(answerText(r,x.id,"ko"),x.ko);
  }
  assert.equal(quizSubmission(card,{body:"a"}),null);
  assert.equal(quizSubmission(card,{body:"both",prediction:"both"}),null);
});
test("48시간 보류, 즐겨찾기와 회원 구분, L3·L4, 야간 가중치와 소진",()=>{
  const now=Date.parse("2026-12-19T13:00:00Z"),pool=allRounds([],"A","B");
  const id=pool[0].id,p={...emptyPrefs,stars:[id],snoozed:{[id]:now+snoozeMs}};
  assert.notEqual(quizPrefsKey("c","A"),quizPrefsKey("c","B"));
  const f={...resetFilters,starred:true};
  assert.deepEqual(candidates(pool,f,p,now+48*3600000-1),[]);
  assert.deepEqual(candidates(pool,f,p,now+48*3600000).map(x=>x.id),[id]);
  assert.equal(candidates(pool,{...resetFilters,level:3},p,now).length,21);
  const l4={...pool[0],level:4,category:"intimate",defaultRandom:false};
  assert.equal(matches(l4,resetFilters,p),false);
  assert.equal(matches(l4,{...resetFilters,level:4},p),false);
  assert.equal(matches(l4,{...resetFilters,level:4,category:"intimate"},p),true);
  const night=pool.find(q=>q.tags.includes("night"));
  assert.deepEqual([-1,0,2,3].map(h=>nightWeight(night,now+h*3600000)),[1,1.5,1.5,1]);
  assert.equal(draw([],[],now),undefined);
  const pick=draw(pool,pool.slice(0,2),now,()=>0);
  assert.ok(pool.slice(0,2).every(c=>c.category!==pick.category));
  const done=allRounds(catalog.map(q=>row("A",q.id,"a")),"A","B");
  assert.deepEqual(candidates(done,resetFilters,p,now),[]);
});
