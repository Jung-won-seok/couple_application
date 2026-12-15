import test from "node:test";
import assert from "node:assert/strict";
import {
  newCard,
  cardHints,
  cardTopics,
  prepareCard,
  readCard,
  findCards,
} from "../lib/aboutCards.ts";

const card = {
  ...newCard("ko"),
  id: "1",
  author_id: "a",
  updated_at: "2026-12-15T15:00:00+00:00",
  revision: 1,
  title: "산책",
  body: "먼저 손을 잡아 줘.",
  translated_title: "Прогулка",
  translated_body: "Возьми меня за руку, когда идёт снег.",
};

test("빈 카드, 7개 주제와 3개 힌트는 양쪽 언어를 지원한다", () => {
  assert.equal(Object.keys(cardTopics).length, 7);
  assert.equal(cardHints.length, 3);
  for (const lang of ["ko", "ru"]) {
    assert.equal(newCard(lang).body, "");
    assert.equal(newCard(lang).source_lang, lang);
    assert.ok([...cardHints, ...Object.values(cardTopics)].every((hint) => hint[lang]));
  }
});

test("읽는 사람의 언어, 원문 전환, 제목만 미번역, 원문만 있는 글", () => {
  assert.equal(readCard(card, "ru").title, "Прогулка");
  assert.equal(readCard(card, "ru").body, card.translated_body);
  assert.equal(readCard(card, card.source_lang).body, card.body);
  assert.equal(readCard({ ...card, translated_title: "" }, "ru").titleLang, "ko");
  const russian = { ...card, source_lang: "ru", body: "Привет", translated_body: "안녕" };
  assert.equal(readCard(russian, "ko").body, "안녕");
  assert.equal(readCard({ ...russian, translated_body: "" }, "ko").body, "Привет");
});

test("원문이 달라지면 이전 번역을 지우고 동시에 새로 쓴 번역은 남긴다", () => {
  const updated = { ...card, body: " 같이 춤추자 " };
  const clean = prepareCard(updated, card);
  assert.equal(clean.body, "같이 춤추자");
  assert.equal(clean.translated_body, "");
  assert.equal(clean.translated_title, "");
  assert.equal("author_id" in clean, false);
  assert.equal("revision" in clean, false);
  assert.equal(prepareCard({ ...card, body: " \n " }, card).body, "");
  assert.equal(prepareCard({ ...card, pinned: true }, card).translated_body, card.translated_body);
  assert.equal(prepareCard({ ...card, title: "다른 제목" }, card).translated_title, "");
  assert.equal(
    prepareCard({ ...updated, translated_body: "Потанцуем" }, card).translated_body,
    "Потанцуем",
  );
});

test("작성자와 카테고리 필터, 양쪽 언어 검색, 상단 고정 뒤 최근순", () => {
  const list = [
    { ...card, id: "2", author_id: "b" },
    { ...card, id: "3", updated_at: "2026-12-01T01:00:00Z" },
    { ...card, id: "4", category: "other", pinned: true, updated_at: "2026-11-01T01:00:00Z" },
    card,
  ];
  assert.deepEqual(
    findCards(list, "a", "", "").map(({ id }) => id),
    ["4", "1", "3"],
  );
  assert.deepEqual(
    findCards(list, "b", "", "산책").map(({ id }) => id),
    ["2"],
  );
  assert.deepEqual(findCards(list, "b", "other", "산책"), []);
  for (const search of [" ПРОГУЛКА ", "идет", "잡아", "산책".normalize("NFD")])
    assert.deepEqual(
      findCards(list, "a", "likes", search).map(({ id }) => id),
      ["1", "3"],
    );
});
